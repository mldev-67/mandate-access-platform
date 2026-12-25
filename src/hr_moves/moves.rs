use super::personal_cards::{is_org_employee, is_org_hr};
use super::*;

// ============================================================================
// Routing helpers for HR moves (pure, unit-tested)
// ============================================================================

pub(super) fn compute_route_code(op: &str, applicant_role: &str) -> Result<&'static str> {
    let is_manager = applicant_role == "manager";
    match (op, is_manager) {
        ("transfer_org", false) => Ok("1C"),
        ("transfer_org", true) => Ok("1P"),
        ("change_job", false) => Ok("2C"),
        ("change_job", true) => Ok("2P"),
        ("add_job", false) => Ok("3C"),
        ("add_job", true) => Ok("3P"),
        ("add_org", false) => Ok("4C"),
        ("add_org", true) => Ok("4P"),
        _ => Err(Error(422, "Недопустимый тип кадровой операции")),
    }
}

pub(super) fn initial_submit_routing(
    applicant_role: &str,
    has_supervisor: bool,
) -> (&'static str, &'static str) {
    if applicant_role == "manager" || !has_supervisor {
        ("hr_processing", "hr")
    } else {
        ("manager_review", "manager")
    }
}

fn employer_doc_kind(op: &str) -> &'static str {
    match op {
        "transfer_org" => "Приказ о переводе к другому работодателю / соглашение о переводе",
        "change_job" => "Дополнительное соглашение и приказ о переводе",
        "add_job" => "Дополнительное соглашение о совмещении / внутреннем совместительстве",
        "add_org" => "Трудовой договор о внешнем совместительстве",
        _ => "Кадровый документ",
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn build_move_summary(
    op: &str,
    applicant_role: &str,
    has_supervisor: bool,
    source_assignment: Option<&V>,
    other_active: &[V],
    target_org: &str,
    target_dept: &str,
    target_job: &str,
    is_manager_role: bool,
) -> V {
    let ends_source = matches!(op, "transfer_org" | "change_job");
    let will_end = if ends_source {
        source_assignment.cloned().unwrap_or(V::Null)
    } else {
        V::Null
    };
    let mut will_keep = other_active.to_vec();
    if !ends_source && let Some(src) = source_assignment {
        will_keep.insert(0, src.clone());
    }
    let (_, approver_role) = initial_submit_routing(applicant_role, has_supervisor);
    json!({
        "willEnd": will_end,
        "willKeep": will_keep,
        "willAdd": {
            "orgId": target_org,
            "dept": target_dept,
            "job": target_job,
            "isManagerRole": is_manager_role
        },
        "approverRole": approver_role,
        "docEmployer": employer_doc_kind(op)
    })
}

fn is_self_restricted_action(action: &str) -> bool {
    matches!(
        action,
        "manager_approve"
            | "manager_return"
            | "manager_reject"
            | "hr_approve"
            | "hr_return"
            | "hr_reject"
            | "hr_prepare_doc"
            | "sign_employer"
            | "apply"
    )
}

pub(super) fn check_no_self_action(action: &str, applicant_login: &str, actor_login: &str) -> Result<()> {
    if is_self_restricted_action(action) && applicant_login == actor_login {
        return Err(Error(
            403,
            "Нельзя согласовывать или применять собственное заявление",
        ));
    }
    Ok(())
}

// ============================================================================
// Assignments & HR moves HTTP handlers
// ============================================================================

pub async fn list_assignments(
    State(pool): State<PgPool>,
    Path(org): Path<String>,
    Query(params): Query<HashMap<String, String>>,
    h: HeaderMap,
) -> Result<Response> {
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, false).await?;
    if !is_org_employee(&u) {
        tx.commit().await?;
        return Err(denied());
    }
    tenant(&mut tx, &org).await?;

    let mine = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id', a.id,
            'orgId', a.org,
            'orgCode', o.code,
            'orgTitle', o.title,
            'person', a.person,
            'dept', a.dept,
            'job', a.job,
            'managerId', a.manager_id,
            'serviceRole', a.service_role,
            'basis', a.basis,
            'validFrom', a.valid_from,
            'validTo', a.valid_to,
            'isPrimary', a.is_primary,
            'status', a.status,
            'version', a.version
         )
         FROM employee_assignment a
         JOIN org o ON o.id=a.org
         WHERE a.org=$1 AND a.person=$2
         ORDER BY (a.status='active') DESC, a.is_primary DESC, a.valid_from DESC, a.id",
    )
    .bind(&org)
    .bind(&u.person)
    .fetch_all(&mut *tx)
    .await?;

    let orgs = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id', o.id,
            'code', o.code,
            'title', o.title,
            'city', o.city,
            'hq', o.hq
         )
         FROM org o
         ORDER BY o.code NULLS LAST, o.title",
    )
    .fetch_all(&mut *tx)
    .await?;

    let target_org = params
        .get("targetOrg")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(org.as_str());
    let target_exists: bool = scalar("SELECT EXISTS(SELECT FROM org WHERE id=$1)")
        .bind(target_org)
        .fetch_one(&mut *tx)
        .await?;
    require(target_exists, missing())?;

    // Temporarily switch tenant ONLY to read published active department entries
    // of the selected target entity (no staff names or internal docs leaked).
    tenant(&mut tx, target_org).await?;
    let published_targets = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id', d.id,
            'orgId', d.org,
            'name', d.name,
            'parent', d.parent,
            'hasManager', d.manager IS NOT NULL
         )
         FROM department d
         WHERE d.org=$1 AND d.status='active'
         ORDER BY d.name",
    )
    .bind(target_org)
    .fetch_all(&mut *tx)
    .await?;
    tenant(&mut tx, &org).await?;

    tx.commit().await?;
    Ok(no_store_json(json!({
        "mine": mine,
        "publishedTargets": published_targets,
        "orgs": orgs
    })))
}

async fn fetch_moves_sql(
    db: &mut PgConnection,
    org: &str,
    where_clause: &str,
    bind_login: Option<&str>,
    bind_person: Option<&str>,
) -> Result<Vec<V>> {
    let sql = format!(
        "SELECT jsonb_build_object(
            'id', r.id,
            'orgId', r.org,
            'orgCode', o.code,
            'orgTitle', o.title,
            'transferGroupId', r.transfer_group_id,
            'op', r.op,
            'routeCode', r.route_code,
            'applicantPerson', r.applicant_person,
            'applicantLogin', r.applicant_login,
            'applicantName', (SELECT e.name FROM employee e WHERE e.org=r.org AND e.id=r.applicant_person),
            'applicantDept', (SELECT e.dept FROM employee e WHERE e.org=r.org AND e.id=r.applicant_person),
            'applicantRole', r.applicant_role,
            'sourceAssignmentId', r.source_assignment_id,
            'targetOrg', r.target_org,
            'targetOrgTitle', t_o.title,
            'targetDept', r.target_dept,
            'targetJob', r.target_job,
            'targetManagerId', r.target_manager_id,
            'isManagerRole', r.is_manager_role,
            'effectiveDate', r.effective_date,
            'endDate', r.end_date,
            'reason', r.reason,
            'basis', r.basis,
            'status', r.status,
            'currentOwnerRole', r.current_owner_role,
            'version', r.version,
            'summary', r.summary,
            'history', r.history,
            'managerDecidedBy', r.manager_decided_by,
            'managerDecidedAt', r.manager_decided_at,
            'hrDecidedBy', r.hr_decided_by,
            'hrDecidedAt', r.hr_decided_at,
            'appliedAt', r.applied_at,
            'comment', r.comment,
            'createdAt', r.created_at,
            'updatedAt', r.updated_at,
            'docs', coalesce((
                SELECT jsonb_agg(jsonb_build_object(
                    'id', d.id,
                    'kind', d.kind,
                    'title', d.title,
                    'docNumber', d.doc_number,
                    'version', d.version,
                    'basis', d.basis,
                    'employeeSignedAt', d.employee_signed_at,
                    'employerSignedAt', d.employer_signed_at,
                    'employerSigner', d.employer_signer,
                    'ackAt', d.ack_at,
                    'scanRef', d.scan_ref,
                    'originalLocation', d.original_location,
                    'createdAt', d.created_at
                ) ORDER BY d.created_at ASC)
                FROM hr_change_doc d
                WHERE d.org=r.org AND d.request_id=r.id
            ), '[]'::jsonb)
         )
         FROM hr_change_request r
         JOIN org o ON o.id=r.org
         JOIN org t_o ON t_o.id=r.target_org
         WHERE {where_clause}
         ORDER BY r.updated_at DESC"
    );
    let mut query = scalar::<_, V>(&sql).bind(org);
    if let Some(login) = bind_login {
        query = query.bind(login);
    }
    if let Some(person) = bind_person {
        query = query.bind(person);
    }
    Ok(query.fetch_all(db).await?)
}

pub async fn list_hr_moves(
    State(pool): State<PgPool>,
    Path(org): Path<String>,
    h: HeaderMap,
) -> Result<Response> {
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, false).await?;
    if !is_org_employee(&u) {
        tx.commit().await?;
        return Err(denied());
    }
    tenant(&mut tx, &org).await?;

    let mut mine = fetch_moves_sql(
        &mut tx,
        &org,
        "r.org=$1 AND r.applicant_login=$2",
        Some(&u.login),
        None,
    )
    .await?;

    // Include paired mirror requests in target orgs strictly for the SAME applicant login & transfer_group_id.
    let paired_targets: Vec<(String, String)> = sqlx::query_as(
        "SELECT DISTINCT target_org, transfer_group_id
         FROM hr_change_request
         WHERE org=$1 AND applicant_login=$2
           AND transfer_group_id IS NOT NULL
           AND target_org<>$1",
    )
    .bind(&org)
    .bind(&u.login)
    .fetch_all(&mut *tx)
    .await?;
    for (target_org, grp_id) in paired_targets {
        tenant(&mut tx, &target_org).await?;
        let mut paired = scalar::<_, V>(
            "SELECT jsonb_build_object(
                'id', r.id, 'orgId', r.org, 'orgCode', o.code, 'orgTitle', o.title,
                'transferGroupId', r.transfer_group_id, 'op', r.op, 'routeCode', r.route_code,
                'applicantPerson', r.applicant_person, 'applicantLogin', r.applicant_login,
                'applicantRole', r.applicant_role, 'targetOrg', r.target_org,
                'targetOrgTitle', t_o.title, 'targetDept', r.target_dept, 'targetJob', r.target_job,
                'effectiveDate', r.effective_date, 'endDate', r.end_date, 'reason', r.reason,
                'status', r.status, 'currentOwnerRole', r.current_owner_role, 'version', r.version,
                'summary', r.summary, 'history', r.history, 'createdAt', r.created_at, 'updatedAt', r.updated_at,
                'docs', '[]'::jsonb
             )
             FROM hr_change_request r
             JOIN org o ON o.id=r.org
             JOIN org t_o ON t_o.id=r.target_org
             WHERE r.org=$1 AND r.transfer_group_id=$2 AND r.applicant_login=$3",
        )
        .bind(&target_org)
        .bind(&grp_id)
        .bind(&u.login)
        .fetch_all(&mut *tx)
        .await?;
        mine.append(&mut paired);
    }
    tenant(&mut tx, &org).await?;

    let manager_queue = if u.role == "manager" {
        fetch_moves_sql(
            &mut tx,
            &org,
            "r.org=$1 AND r.status='manager_review'
               AND r.applicant_role<>'manager'
               AND r.applicant_login<>$2
               AND (
                   EXISTS(SELECT FROM employee_supervisor s
                          WHERE s.org=r.org AND s.supervisor=$3 AND s.person=r.applicant_person)
                   OR EXISTS(SELECT FROM employee target JOIN employee mgr ON mgr.org=target.org
                             WHERE target.org=r.org AND target.id=r.applicant_person
                               AND mgr.id=$3 AND target.dept=mgr.dept)
               )",
            Some(&u.login),
            Some(&u.person),
        )
        .await?
    } else {
        vec![]
    };

    let hr_queue = if is_org_hr(&u) {
        fetch_moves_sql(&mut tx, &org, "r.org=$1 AND r.status<>'draft'", None, None).await?
    } else {
        vec![]
    };

    tx.commit().await?;
    Ok(no_store_json(json!({
        "mine": mine,
        "managerQueue": manager_queue,
        "hrQueue": hr_queue
    })))
}

async fn has_dept_supervisor(db: &mut PgConnection, org: &str, person: &str) -> Result<bool> {
    Ok(scalar::<_, bool>(
        "SELECT EXISTS(SELECT FROM employee_supervisor WHERE org=$1 AND person=$2)",
    )
    .bind(org)
    .bind(person)
    .fetch_one(db)
    .await?)
}

pub async fn create_hr_move(
    State(pool): State<PgPool>,
    Path(org): Path<String>,
    h: HeaderMap,
    Json(body): Json<V>,
) -> Result<Response> {
    let key = idempotency_key(&h)?;
    let hash = digest(&format!("hr-moves/create/{org}/{body}"));
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, true).await?;
    if !is_org_employee(&u) {
        tx.commit().await?;
        return Err(denied());
    }
    q("SELECT id FROM org WHERE id=$1 FOR UPDATE")
        .bind(&org)
        .fetch_one(&mut *tx)
        .await?;
    tenant(&mut tx, &org).await?;
    if let Some(cached) = check_idempotency(&mut tx, &u.login, key, &hash).await? {
        tx.commit().await?;
        return Ok(no_store_json(cached));
    }

    let op = field(&body, "op")?;
    let route_code = compute_route_code(op, &u.role)?;
    let submit = body["submit"].as_bool().unwrap_or(false);
    let target_org = opt_field(&body, "targetOrg")?.unwrap_or(&org).to_owned();
    let target_dept = field(&body, "targetDept")?.to_owned();
    let target_job = field(&body, "targetJob")?.to_owned();
    let target_manager_id = opt_field(&body, "targetManagerId")?.map(str::to_owned);
    let is_manager_role = body["isManagerRole"].as_bool().unwrap_or(false);
    let reason = field(&body, "reason")?.to_owned();
    let basis = opt_field(&body, "basis")?.map(str::to_owned);
    let effective_date = field(&body, "effectiveDate")?
        .parse::<NaiveDate>()
        .map_err(|_| invalid())?;
    crate::commands::valid_year(effective_date.year())?;
    let end_date = match opt_field(&body, "endDate")? {
        Some(raw) => {
            let d = raw.parse::<NaiveDate>().map_err(|_| invalid())?;
            crate::commands::valid_year(d.year())?;
            require(
                d >= effective_date,
                Error(422, "Дата окончания раньше даты начала"),
            )?;
            Some(d)
        }
        None => None,
    };

    let target_exists: bool = scalar("SELECT EXISTS(SELECT FROM org WHERE id=$1)")
        .bind(&target_org)
        .fetch_one(&mut *tx)
        .await?;
    require(target_exists, Error(422, "Выбранная компания не найдена"))?;

    // Check target department is published/active in targetOrg.
    tenant(&mut tx, &target_org).await?;
    let dept_ok: bool = scalar(
        "SELECT EXISTS(SELECT FROM department WHERE org=$1 AND name=$2 AND status='active')",
    )
    .bind(&target_org)
    .bind(&target_dept)
    .fetch_one(&mut *tx)
    .await?;
    tenant(&mut tx, &org).await?;
    require(
        dept_ok,
        Error(422, "Целевое подразделение не найдено или расформировано"),
    )?;

    // Resolve source assignment (required or primary for change_job/transfer_org).
    let requested_src = opt_field(&body, "sourceAssignmentId")?.map(str::to_owned);
    let active_assignments = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id', id, 'orgId', org, 'dept', dept, 'job', job, 'isPrimary', is_primary
         )
         FROM employee_assignment
         WHERE org=$1 AND person=$2 AND status='active'
         ORDER BY is_primary DESC, valid_from DESC, id",
    )
    .bind(&org)
    .bind(&u.person)
    .fetch_all(&mut *tx)
    .await?;

    let source_assignment: Option<V> = if let Some(ref src_id) = requested_src {
        let found = active_assignments
            .iter()
            .find(|a| a["id"].as_str() == Some(src_id.as_str()))
            .cloned();
        require(
            found.is_some(),
            Error(422, "Выбранное назначение не найдено среди действующих"),
        )?;
        found
    } else {
        active_assignments.first().cloned()
    };
    let source_id = source_assignment
        .as_ref()
        .and_then(|a| a["id"].as_str())
        .map(str::to_owned);
    let other_active: Vec<V> = active_assignments
        .into_iter()
        .filter(|a| a["id"].as_str() != source_id.as_deref())
        .collect();

    let has_sup = has_dept_supervisor(&mut tx, &org, &u.person).await?;
    let summary = build_move_summary(
        op,
        &u.role,
        has_sup,
        source_assignment.as_ref(),
        &other_active,
        &target_org,
        &target_dept,
        &target_job,
        is_manager_role,
    );

    let (status, owner_role) = if submit {
        initial_submit_routing(&u.role, has_sup)
    } else {
        ("draft", "employee")
    };
    let transfer_group_id = if matches!(op, "transfer_org" | "add_org") && target_org != org {
        Some(format!("grp-{}", uid()))
    } else {
        None
    };

    let id = uid();
    let history = json!([history_entry(
        &u.login,
        &u.role,
        if submit {
            "Заявление подано"
        } else {
            "Черновик создан"
        },
        None,
    )]);

    q("INSERT INTO hr_change_request(
            id, org, transfer_group_id, op, route_code,
            applicant_person, applicant_login, applicant_role,
            source_assignment_id, target_org, target_dept, target_job,
            target_manager_id, is_manager_role, effective_date, end_date,
            reason, basis, status, current_owner_role, version, summary, history
         ) VALUES(
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,1,$21,$22
         )")
    .bind(&id)
    .bind(&org)
    .bind(&transfer_group_id)
    .bind(op)
    .bind(route_code)
    .bind(&u.person)
    .bind(&u.login)
    .bind(&u.role)
    .bind(&source_id)
    .bind(&target_org)
    .bind(&target_dept)
    .bind(&target_job)
    .bind(&target_manager_id)
    .bind(is_manager_role)
    .bind(effective_date)
    .bind(end_date)
    .bind(&reason)
    .bind(&basis)
    .bind(status)
    .bind(owner_role)
    .bind(&summary)
    .bind(&history)
    .execute(&mut *tx)
    .await?;

    // For cross-org transfer / external secondary job, create the mirror request in targetOrg
    // (NEVER invokes legacy dismissal or blocks access in org A!).
    if let Some(ref grp_id) = transfer_group_id {
        tenant(&mut tx, &target_org).await?;
        let mirror_id = uid();
        q("INSERT INTO hr_change_request(
                id, org, transfer_group_id, op, route_code,
                applicant_person, applicant_login, applicant_role,
                source_assignment_id, target_org, target_dept, target_job,
                target_manager_id, is_manager_role, effective_date, end_date,
                reason, basis, status, current_owner_role, version, summary, history
             ) VALUES(
                $1,$2,$3,$4,$5,$6,$7,$8,NULL,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,1,$20,$21
             )")
        .bind(&mirror_id)
        .bind(&target_org)
        .bind(grp_id)
        .bind(op)
        .bind(route_code)
        .bind(&u.person)
        .bind(&u.login)
        .bind(&u.role)
        .bind(&target_org)
        .bind(&target_dept)
        .bind(&target_job)
        .bind(&target_manager_id)
        .bind(is_manager_role)
        .bind(effective_date)
        .bind(end_date)
        .bind(&reason)
        .bind(&basis)
        .bind(if submit { "hr_processing" } else { "draft" })
        .bind(if submit { "hr" } else { "employee" })
        .bind(&summary)
        .bind(&history)
        .execute(&mut *tx)
        .await?;
        if submit {
            let mirror_body =
                format!("Входящее заявление {route_code} на {target_dept} / {target_job}");
            emit_notice(
                &mut tx,
                &target_org,
                None,
                Some("hr"),
                "Входящее кадровое заявление",
                &mirror_body,
                "hr_move",
                Some("hrdocs"),
                Some(&mirror_id),
            )
            .await?;
        }
        tenant(&mut tx, &org).await?;
    }

    if submit {
        let notice_body = format!("Заявление {route_code}: {target_dept} / {target_job}");
        emit_notice(
            &mut tx,
            &org,
            None,
            Some(owner_role),
            "Новое кадровое заявление",
            &notice_body,
            "hr_move",
            Some("hrdocs"),
            Some(&id),
        )
        .await?;
    }

    audit(
        &mut tx,
        &org,
        &u.login,
        if submit {
            "Подача кадрового заявления"
        } else {
            "Создание черновика кадрового заявления"
        },
        &format!("{route_code}:{id}"),
    )
    .await?;

    let reply = json!({
        "id": id,
        "transferGroupId": transfer_group_id,
        "routeCode": route_code,
        "status": status,
        "currentOwnerRole": owner_role,
        "version": 1,
        "summary": summary
    });
    store_idempotency(&mut tx, &u.login, key, &hash, &reply).await?;
    tx.commit().await?;
    Ok(no_store_json(reply))
}

pub async fn action_hr_move(
    State(pool): State<PgPool>,
    Path((org, id)): Path<(String, String)>,
    h: HeaderMap,
    Json(body): Json<V>,
) -> Result<Response> {
    let key = idempotency_key(&h)?;
    let hash = digest(&format!("hr-moves/action/{org}/{id}/{body}"));
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, true).await?;
    if !is_org_employee(&u) {
        tx.commit().await?;
        return Err(denied());
    }
    q("SELECT id FROM org WHERE id=$1 FOR UPDATE")
        .bind(&org)
        .fetch_one(&mut *tx)
        .await?;
    tenant(&mut tx, &org).await?;
    if let Some(cached) = check_idempotency(&mut tx, &u.login, key, &hash).await? {
        tx.commit().await?;
        return Ok(no_store_json(cached));
    }

    let action = field(&body, "action")?;
    let expected_version = body["version"]
        .as_i64()
        .and_then(|n| i32::try_from(n).ok())
        .filter(|n| *n > 0)
        .ok_or(Error(422, "Укажите текущую версию заявления"))?;
    let comment = opt_field(&body, "comment")?;

    let row = q(
        "SELECT id, op, route_code, applicant_person, applicant_login, applicant_role,
                source_assignment_id, target_org, target_dept, target_job,
                target_manager_id, is_manager_role, effective_date, end_date, basis,
                status, current_owner_role, version, history
         FROM hr_change_request
         WHERE org=$1 AND id=$2
         FOR UPDATE",
    )
    .bind(&org)
    .bind(&id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(missing)?;

    let op: String = row.get("op");
    let route_code: String = row.get("route_code");
    let applicant_person: String = row.get("applicant_person");
    let applicant_login: String = row.get("applicant_login");
    let applicant_role: String = row.get("applicant_role");
    let source_assignment_id: Option<String> = row.get("source_assignment_id");
    let target_org: String = row.get("target_org");
    let target_dept: String = row.get("target_dept");
    let target_job: String = row.get("target_job");
    let target_manager_id: Option<String> = row.get("target_manager_id");
    let is_manager_role: bool = row.get("is_manager_role");
    let effective_date: NaiveDate = row.get("effective_date");
    let end_date: Option<NaiveDate> = row.get("end_date");
    let req_basis: Option<String> = row.get("basis");
    let cur_status: String = row.get("status");
    let cur_version: i32 = row.get("version");
    let cur_history: V = row.get("history");

    require(
        cur_version == expected_version,
        Error(
            409,
            "Версия заявления устарела. Обновите данные и повторите",
        ),
    )?;

    if let Err(err) = check_no_self_action(action, &applicant_login, &u.login) {
        audit(
            &mut tx,
            &org,
            &u.login,
            "Отказ в доступе",
            "Попытка самоутверждения кадрового заявления",
        )
        .await?;
        tx.commit().await?;
        return Err(err);
    }

    let next_version = cur_version + 1;
    let (next_status, next_owner, audit_label) = match action {
        "submit" => {
            require(applicant_login == u.login, denied())?;
            require(
                matches!(cur_status.as_str(), "draft" | "returned"),
                Error(
                    409,
                    "Отправить можно только черновик или возвращённое заявление",
                ),
            )?;
            let has_sup = has_dept_supervisor(&mut tx, &org, &applicant_person).await?;
            let (st, owner) = initial_submit_routing(&applicant_role, has_sup);
            let history = append_history(
                &cur_history,
                history_entry(&u.login, &u.role, "Заявление отправлено", comment),
            );
            q("UPDATE hr_change_request
                 SET status=$3, current_owner_role=$4, version=$5, comment=$6,
                     history=$7, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(st)
            .bind(owner)
            .bind(next_version)
            .bind(comment)
            .bind(&history)
            .execute(&mut *tx)
            .await?;
            emit_notice(
                &mut tx,
                &org,
                None,
                Some(owner),
                "Кадровое заявление на рассмотрение",
                &format!("Заявление {route_code}: {target_dept} / {target_job}"),
                "hr_move",
                Some("hrdocs"),
                Some(&id),
            )
            .await?;
            (st, owner, "Подача кадрового заявления")
        }
        "withdraw" => {
            require(applicant_login == u.login, denied())?;
            require(
                matches!(
                    cur_status.as_str(),
                    "draft"
                        | "submitted"
                        | "manager_review"
                        | "hr_processing"
                        | "returned"
                        | "awaiting_signatures"
                ),
                Error(409, "Заявление уже завершено"),
            )?;
            let history = append_history(
                &cur_history,
                history_entry(&u.login, &u.role, "Отозвано заявителем", comment),
            );
            q("UPDATE hr_change_request
                 SET status='cancelled', current_owner_role='employee', version=$3,
                     comment=$4, history=$5, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(next_version)
            .bind(comment)
            .bind(&history)
            .execute(&mut *tx)
            .await?;
            ("cancelled", "employee", "Отзыв кадрового заявления")
        }
        "manager_approve" | "manager_return" | "manager_reject" => {
            u.allow(&["manager"])?;
            require(
                applicant_role != "manager",
                Error(403, "Заявления руководителей согласует только отдел кадров"),
            )?;
            require(
                cur_status == "manager_review",
                Error(409, "Заявление не ожидает решения руководителя"),
            )?;
            if action != "manager_approve" {
                require(
                    comment.is_some(),
                    Error(422, "Укажите комментарий к решению"),
                )?;
            }
            let (st, owner, h_act, a_lbl) = match action {
                "manager_approve" => (
                    "hr_processing",
                    "hr",
                    "Согласовано руководителем",
                    "Согласование кадрового заявления руководителем",
                ),
                "manager_return" => (
                    "returned",
                    "employee",
                    "Возвращено руководителем",
                    "Возврат кадрового заявления руководителем",
                ),
                _ => (
                    "rejected",
                    "employee",
                    "Отклонено руководителем",
                    "Отклонение кадрового заявления руководителем",
                ),
            };
            let history = append_history(
                &cur_history,
                history_entry(&u.login, &u.role, h_act, comment),
            );
            q("UPDATE hr_change_request
                 SET status=$3, current_owner_role=$4, version=$5, comment=$6,
                     manager_decided_by=$7, manager_decided_at=now(),
                     history=$8, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(st)
            .bind(owner)
            .bind(next_version)
            .bind(comment)
            .bind(&u.login)
            .bind(&history)
            .execute(&mut *tx)
            .await?;
            emit_notice(
                &mut tx,
                &org,
                if owner == "employee" {
                    Some(&applicant_person)
                } else {
                    None
                },
                if owner == "hr" { Some("hr") } else { None },
                h_act,
                &format!("Заявление {route_code}: {target_dept} / {target_job}"),
                "hr_move",
                Some("hrdocs"),
                Some(&id),
            )
            .await?;
            (st, owner, a_lbl)
        }
        "hr_approve" | "hr_return" | "hr_reject" => {
            require(is_org_hr(&u), denied())?;
            if action == "hr_approve" {
                require(
                    cur_status == "hr_processing",
                    Error(409, "Заявление не находится в работе у кадров"),
                )?;
            } else {
                require(
                    matches!(
                        cur_status.as_str(),
                        "hr_processing" | "awaiting_signatures" | "scheduled"
                    ),
                    Error(409, "Недопустимый статус для решения кадров"),
                )?;
                require(
                    comment.is_some(),
                    Error(422, "Укажите комментарий к решению"),
                )?;
            }
            let (st, owner, h_act, a_lbl) = match action {
                "hr_approve" => (
                    "awaiting_signatures",
                    "employee",
                    "Одобрено кадрами — ожидает подписей",
                    "Одобрение кадрового заявления кадрами",
                ),
                "hr_return" => (
                    "returned",
                    "employee",
                    "Возвращено кадрами",
                    "Возврат кадрового заявления кадрами",
                ),
                _ => (
                    "rejected",
                    "employee",
                    "Отклонено кадрами",
                    "Отклонение кадрового заявления кадрами",
                ),
            };
            let history = append_history(
                &cur_history,
                history_entry(&u.login, &u.role, h_act, comment),
            );
            q("UPDATE hr_change_request
                 SET status=$3, current_owner_role=$4, version=$5, comment=$6,
                     hr_decided_by=$7, hr_decided_at=now(),
                     history=$8, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(st)
            .bind(owner)
            .bind(next_version)
            .bind(comment)
            .bind(&u.login)
            .bind(&history)
            .execute(&mut *tx)
            .await?;
            emit_notice(
                &mut tx,
                &org,
                Some(&applicant_person),
                None,
                h_act,
                &format!("Заявление {route_code}: {target_dept} / {target_job}"),
                "hr_move",
                Some("hrdocs"),
                Some(&id),
            )
            .await?;
            (st, owner, a_lbl)
        }
        "hr_prepare_doc" => {
            require(is_org_hr(&u), denied())?;
            require(
                matches!(cur_status.as_str(), "hr_processing" | "awaiting_signatures"),
                Error(409, "Подготовка документа недоступна на текущем этапе"),
            )?;
            let kind = field(&body, "kind")?;
            let title = field(&body, "title")?;
            let doc_number = opt_field(&body, "docNumber")?;
            let doc_basis = opt_field(&body, "basis")?;
            let scan_ref = opt_field(&body, "scanRef")?;
            let orig_loc = opt_field(&body, "originalLocation")?;
            q("INSERT INTO hr_change_doc(
                    id, org, request_id, kind, title, doc_number, version,
                    basis, scan_ref, original_location
                 ) VALUES($1,$2,$3,$4,$5,$6,1,$7,$8,$9)")
            .bind(uid())
            .bind(&org)
            .bind(&id)
            .bind(kind)
            .bind(title)
            .bind(doc_number)
            .bind(doc_basis)
            .bind(scan_ref)
            .bind(orig_loc)
            .execute(&mut *tx)
            .await?;
            let history = append_history(
                &cur_history,
                history_entry(
                    &u.login,
                    &u.role,
                    "Подготовлен кадровый документ",
                    Some(title),
                ),
            );
            q("UPDATE hr_change_request
                 SET status='awaiting_signatures', current_owner_role='employee',
                     version=$3, hr_decided_by=coalesce(hr_decided_by,$4),
                     hr_decided_at=coalesce(hr_decided_at,now()),
                     history=$5, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(next_version)
            .bind(&u.login)
            .bind(&history)
            .execute(&mut *tx)
            .await?;
            emit_notice(
                &mut tx,
                &org,
                Some(&applicant_person),
                None,
                "Документ на подписание",
                &format!("Подготовлен документ по заявлению {route_code}"),
                "hr_move",
                Some("hrdocs"),
                Some(&id),
            )
            .await?;
            (
                "awaiting_signatures",
                "employee",
                "Подготовка документа по кадровому заявлению",
            )
        }
        "sign_employee" => {
            require(applicant_login == u.login, denied())?;
            require(
                cur_status == "awaiting_signatures",
                Error(409, "Заявление не ожидает подписи сотрудника"),
            )?;
            let doc_id = opt_field(&body, "docId")?;
            let affected = if let Some(did) = doc_id {
                q("UPDATE hr_change_doc
                     SET employee_signed_at=now(), ack_at=now()
                     WHERE org=$1 AND request_id=$2 AND id=$3 AND employee_signed_at IS NULL")
                .bind(&org)
                .bind(&id)
                .bind(did)
                .execute(&mut *tx)
                .await?
                .rows_affected()
            } else {
                q("UPDATE hr_change_doc
                     SET employee_signed_at=now(), ack_at=now()
                     WHERE org=$1 AND request_id=$2 AND employee_signed_at IS NULL")
                .bind(&org)
                .bind(&id)
                .execute(&mut *tx)
                .await?
                .rows_affected()
            };
            require(
                affected > 0,
                Error(409, "Нет документов для подписания сотрудником"),
            )?;
            let history = append_history(
                &cur_history,
                history_entry(&u.login, &u.role, "Подписано сотрудником", comment),
            );
            q("UPDATE hr_change_request
                 SET version=$3, history=$4, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(next_version)
            .bind(&history)
            .execute(&mut *tx)
            .await?;
            (
                "awaiting_signatures",
                "hr",
                "Подписание кадрового документа сотрудником",
            )
        }
        "sign_employer" => {
            u.allow(&["hr", "director"])?;
            require(
                cur_status == "awaiting_signatures",
                Error(409, "Заявление не ожидает подписи работодателя"),
            )?;
            let doc_id = opt_field(&body, "docId")?;
            let affected = if let Some(did) = doc_id {
                q("UPDATE hr_change_doc
                     SET employer_signed_at=now(), employer_signer=$4
                     WHERE org=$1 AND request_id=$2 AND id=$3 AND employer_signed_at IS NULL")
                .bind(&org)
                .bind(&id)
                .bind(did)
                .bind(&u.login)
                .execute(&mut *tx)
                .await?
                .rows_affected()
            } else {
                q("UPDATE hr_change_doc
                     SET employer_signed_at=now(), employer_signer=$3
                     WHERE org=$1 AND request_id=$2 AND employer_signed_at IS NULL")
                .bind(&org)
                .bind(&id)
                .bind(&u.login)
                .execute(&mut *tx)
                .await?
                .rows_affected()
            };
            require(
                affected > 0,
                Error(409, "Нет документов для подписания работодателем"),
            )?;
            let history = append_history(
                &cur_history,
                history_entry(&u.login, &u.role, "Подписано работодателем", comment),
            );
            q("UPDATE hr_change_request
                 SET version=$3, history=$4, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(next_version)
            .bind(&history)
            .execute(&mut *tx)
            .await?;
            (
                "awaiting_signatures",
                "hr",
                "Подписание кадрового документа работодателем",
            )
        }
        "apply" => {
            require(is_org_hr(&u), denied())?;
            require(
                matches!(cur_status.as_str(), "awaiting_signatures" | "scheduled"),
                Error(409, "Нельзя применить заявление на текущем этапе"),
            )?;
            let (total_docs, unsigned_docs): (i64, i64) = sqlx::query_as(
                "SELECT count(*),
                        count(*) FILTER (WHERE employee_signed_at IS NULL OR employer_signed_at IS NULL)
                 FROM hr_change_doc
                 WHERE org=$1 AND request_id=$2",
            )
            .bind(&org)
            .bind(&id)
            .fetch_one(&mut *tx)
            .await?;
            require(
                total_docs > 0 && unsigned_docs == 0,
                Error(
                    409,
                    "Не хватает подписей сторон на подготовленных документах",
                ),
            )?;

            let today = Utc::now().date_naive();
            let final_status = if effective_date > today {
                "scheduled"
            } else {
                "applied"
            };
            let new_asg_status = if effective_date > today {
                "scheduled"
            } else {
                "active"
            };

            let mut was_primary = false;
            if matches!(op.as_str(), "change_job" | "transfer_org")
                && let Some(ref src_id) = source_assignment_id
            {
                was_primary = scalar::<_, bool>(
                    "UPDATE employee_assignment
                     SET status='ended', valid_to=$4, version=version+1, updated_at=now()
                     WHERE org=$1 AND id=$2 AND person=$3 AND status='active'
                     RETURNING is_primary",
                )
                .bind(&org)
                .bind(src_id)
                .bind(&applicant_person)
                .bind(effective_date)
                .fetch_optional(&mut *tx)
                .await?
                .unwrap_or(false);
            }

            if target_org == org {
                let new_service_role = if is_manager_role {
                    "manager"
                } else {
                    "employee"
                };
                let make_primary = op == "change_job" && was_primary;
                let has_emp_in_org: bool =
                    scalar("SELECT EXISTS(SELECT FROM employee WHERE org=$1 AND id=$2)")
                        .bind(&org)
                        .bind(&applicant_person)
                        .fetch_one(&mut *tx)
                        .await?;
                if has_emp_in_org {
                    q("INSERT INTO employee_assignment(
                            id, org, person, dept, job, manager_id, service_role, basis,
                            valid_from, valid_to, is_primary, status, version
                         ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1)")
                    .bind(format!("asg-{}", uid()))
                    .bind(&org)
                    .bind(&applicant_person)
                    .bind(&target_dept)
                    .bind(&target_job)
                    .bind(&target_manager_id)
                    .bind(new_service_role)
                    .bind(&req_basis)
                    .bind(effective_date)
                    .bind(end_date)
                    .bind(make_primary)
                    .bind(new_asg_status)
                    .execute(&mut *tx)
                    .await?;

                    if op == "change_job" && effective_date <= today {
                        q("UPDATE employee
                             SET dept=$3, job=$4, version=version+1
                             WHERE org=$1 AND id=$2")
                        .bind(&org)
                        .bind(&applicant_person)
                        .bind(&target_dept)
                        .bind(&target_job)
                        .execute(&mut *tx)
                        .await?;
                    }
                }
            }

            let history = append_history(
                &cur_history,
                history_entry(
                    &u.login,
                    &u.role,
                    if final_status == "scheduled" {
                        "Запланировано к вступлению в силу"
                    } else {
                        "Кадровое изменение применено"
                    },
                    comment,
                ),
            );
            q("UPDATE hr_change_request
                 SET status=$3, current_owner_role='employee', version=$4,
                     applied_at=now(), comment=$5, history=$6, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(final_status)
            .bind(next_version)
            .bind(comment)
            .bind(&history)
            .execute(&mut *tx)
            .await?;

            emit_notice(
                &mut tx,
                &org,
                Some(&applicant_person),
                None,
                if final_status == "scheduled" {
                    "Кадровое изменение запланировано"
                } else {
                    "Кадровое изменение применено"
                },
                &format!("Заявление {route_code}: {target_dept} / {target_job}"),
                "hr_move",
                Some("hrdocs"),
                Some(&id),
            )
            .await?;
            (final_status, "employee", "Применение кадрового изменения")
        }
        _ => return Err(invalid()),
    };

    audit(
        &mut tx,
        &org,
        &u.login,
        audit_label,
        &format!("{route_code}:{id}"),
    )
    .await?;

    let reply = json!({
        "id": id,
        "routeCode": route_code,
        "status": next_status,
        "currentOwnerRole": next_owner,
        "version": next_version
    });
    store_idempotency(&mut tx, &u.login, key, &hash, &reply).await?;
    tx.commit().await?;
    Ok(no_store_json(reply))
}
