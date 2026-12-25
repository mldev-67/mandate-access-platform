use super::*;

macro_rules! has_dismissal_issue_sql {
    () => {
        "EXISTS(SELECT FROM operation o WHERE o.case_id=c.id AND o.kind='mail' AND o.result='Нужно вручить лично') \
OR EXISTS(SELECT FROM operation o WHERE o.org=c.org AND o.object IN (SELECT p.id FROM power p WHERE p.org=c.org AND p.person=c.person) AND o.kind IN ('sign','revoke') AND o.sync_status IN ('offline','lost','cancelled')) \
OR EXISTS(SELECT FROM seal s WHERE s.org=c.org AND s.person=c.person AND (s.custody_status IN ('missing','lost') OR s.discrepancy_note IS NOT NULL))"
    };
}

const HAS_DISMISSAL_ISSUE_SQL: &str = has_dismissal_issue_sql!();

const COMPLETED_DISMISSAL_SQL: &str = concat!(
    "c.director_approved_at IS NOT NULL \
AND c.cancelled IS NULL \
AND c.corrected IS NULL \
AND c.effective <= now() \
AND NOT EXISTS(SELECT FROM task t WHERE t.case_id=c.id AND t.closed IS NULL) \
AND NOT EXISTS(SELECT FROM power p WHERE p.org=c.org AND p.person=c.person AND p.status IN ('registering','revoking')) \
AND (c.security_confirmed_at IS NOT NULL OR NOT (",
    has_dismissal_issue_sql!(),
    "))"
);

const DISMISSAL_STAGE_EMP_SQL: &str = "(SELECT CASE \
WHEN c.director_approved_at IS NULL THEN 'awaiting_director' \
WHEN c.effective > now() THEN 'scheduled' \
ELSE 'in_progress' END \
FROM dismissal c WHERE c.org=e.org AND c.person=e.id \
AND c.cancelled IS NULL AND c.corrected IS NULL \
ORDER BY c.created DESC LIMIT 1)";

pub async fn network(State(pool): State<PgPool>, h: HeaderMap) -> Result<Json<V>> {
    let mut db = pool.acquire().await?;
    let (login, _) = auth::session(&mut db, &h, false).await?;
    let is_sec: bool =
        scalar("SELECT EXISTS(SELECT FROM employed WHERE login=$1 AND role='security')")
            .bind(&login)
            .fetch_one(&mut *db)
            .await?;
    require(is_sec, denied())?;
    let rows = scalar::<_, V>("SELECT to_jsonb(o) FROM org o ORDER BY o.code NULLS LAST, o.title")
        .fetch_all(&mut *db)
        .await?;
    Ok(Json(json!(rows)))
}
async fn fetch_seals(db: &mut PgConnection, u: &User, id: Option<&str>) -> Result<Vec<V>> {
    Ok(scalar::<_, V>(
        "SELECT to_jsonb(s) || jsonb_build_object(
            'orgId',s.org,'orgCode',o.code,'orgTitle',o.title,
            'custodyStatus',s.custody_status,
            'requestedBy',s.requested_by,
            'requestedAt',s.requested_at,
            'receivedHrAt',s.received_hr_at,
            'receivedHrBy',s.received_hr_by,
            'legalConfirmedAt',s.legal_confirmed_at,
            'legalConfirmedBy',s.legal_confirmed_by,
            'discrepancyNote',s.discrepancy_note
         ) FROM seal s JOIN org o ON o.id=s.org
         WHERE ($1='all' OR s.org=$1)
           AND ($3 OR s.person=$2 OR (s.person IS NULL AND NOT s.lost AND s.custody_status='legal'))
           AND ($4::text IS NULL OR s.id=$4)
         ORDER BY s.id",
    )
    .bind(&u.org)
    .bind(&u.person)
    .bind(u.staff() || u.role == "legal")
    .bind(id)
    .fetch_all(db)
    .await?)
}
async fn fetch_acts(db: &mut PgConnection, u: &User, id: Option<&str>) -> Result<Vec<V>> {
    Ok(scalar::<_, V>(
        "SELECT to_jsonb(a) || jsonb_build_object('orgId',a.org,'orgCode',o.code,'orgTitle',o.title)
         FROM act a JOIN org o ON o.id=a.org
         WHERE ($1='all' OR a.org=$1) AND ($3 OR a.person=$2)
           AND ($4::text IS NULL OR a.id=$4)
         ORDER BY a.created DESC",
    )
    .bind(&u.org)
    .bind(&u.person)
    .bind(u.staff() || u.role == "legal")
    .bind(id)
    .fetch_all(db)
    .await?)
}
async fn fetch_requests(db: &mut PgConnection, u: &User, id: Option<&str>) -> Result<Vec<V>> {
    if u.role == "director" {
        return Ok(vec![]);
    }
    Ok(scalar::<_, V>(
        "SELECT to_jsonb(r) || jsonb_build_object('orgId',r.org,'orgCode',o.code,'orgTitle',o.title)
         FROM request r JOIN org o ON o.id=r.org
         WHERE ($1='all' OR r.org=$1) AND ($3 OR r.person=$2
           OR EXISTS(SELECT FROM employee_supervisor s WHERE s.org=r.org AND s.person=r.person AND s.supervisor=$2))
           AND ($4::text IS NULL OR r.id=$4)
         ORDER BY r.created DESC",
    )
    .bind(&u.org)
    .bind(&u.person)
    .bind(u.staff())
    .bind(id)
    .fetch_all(db)
    .await?)
}
async fn fetch_tasks(db: &mut PgConnection, u: &User, id: Option<&str>) -> Result<Vec<V>> {
    Ok(scalar::<_, V>(
        "SELECT to_jsonb(t) || jsonb_build_object('orgId',t.org,'orgCode',o.code,'orgTitle',o.title)
         FROM task t JOIN org o ON o.id=t.org
         WHERE ($1='all' OR t.org=$1) AND ($3 OR t.person=$2)
           AND ($4::text IS NULL OR t.id=$4)
         ORDER BY t.closed nulls first",
    )
    .bind(&u.org)
    .bind(&u.person)
    .bind(u.staff())
    .bind(id)
    .fetch_all(db)
    .await?)
}
async fn fetch_hr_documents(db: &mut PgConnection, u: &User, id: Option<&str>) -> Result<Vec<V>> {
    if u.via_legal_link {
        return Ok(vec![]);
    }
    Ok(scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id',d.id,'orgId',d.org,'orgCode',o.code,'orgTitle',o.title,
            'person',d.person,'personName',(SELECT e.name FROM employee e WHERE e.org=d.org AND e.id=d.person),
            'category',d.category,'title',d.title,'docNumber',d.doc_number,'fileName',d.file_name,
            'storageLocation',d.storage_location,'status',d.status,
            'employeeSignedAt',d.employee_signed_at,'employerSignedAt',d.employer_signed_at,
            'employerSigner',d.employer_signer,'verifiedBy',d.verified_by,'verifiedAt',d.verified_at,
            'note',d.note,'createdBy',d.created_by,'createdAt',d.created_at
         )
         FROM hr_document d JOIN org o ON o.id=d.org
         WHERE ($1='all' OR d.org=$1) AND ($3 OR d.person=$2)
           AND ($4::text IS NULL OR d.id=$4)
         ORDER BY d.created_at DESC",
    )
    .bind(&u.org)
    .bind(&u.person)
    .bind(u.staff())
    .bind(id)
    .fetch_all(db)
    .await?)
}
async fn fetch_pd_changes(db: &mut PgConnection, u: &User, id: Option<&str>) -> Result<Vec<V>> {
    if u.via_legal_link {
        return Ok(vec![]);
    }
    Ok(scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id',p.id,'orgId',p.org,'orgCode',o.code,'orgTitle',o.title,
            'person',p.person,'personName',(SELECT e.name FROM employee e WHERE e.org=p.org AND e.id=p.person),
            'fieldName',p.field_name,'newValue',p.new_value,'reason',p.reason,'scanRef',p.scan_ref,
            'status',p.status,'hrComment',p.hr_comment,'adv2Required',p.adv2_required,
            'adv2Status',p.adv2_status,'adv2Note',p.adv2_note,
            'reviewedBy',p.reviewed_by,'reviewedAt',p.reviewed_at,'createdAt',p.created_at
         )
         FROM pd_change_request p JOIN org o ON o.id=p.org
         WHERE ($1='all' OR p.org=$1) AND ($3 OR p.person=$2)
           AND ($4::text IS NULL OR p.id=$4)
         ORDER BY p.created_at DESC",
    )
    .bind(&u.org)
    .bind(&u.person)
    .bind(matches!(u.role.as_str(), "hr" | "security" | "audit"))
    .bind(id)
    .fetch_all(db)
    .await?)
}
async fn fetch_authority_catalog(
    db: &mut PgConnection,
    u: &User,
    id: Option<&str>,
) -> Result<Vec<V>> {
    if u.via_legal_link {
        return Ok(vec![]);
    }
    Ok(scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id',a.id,'orgId',a.org,'orgCode',o.code,'orgTitle',o.title,
            'title',a.title,'scope',a.scope,'allowedActions',a.allowed_actions,
            'docCategories',a.doc_categories,'exclusions',a.exclusions,'basis',a.basis,
            'status',a.status,'proposedBy',a.proposed_by,'approvedBy',a.approved_by,
            'approvedAt',a.approved_at,'createdAt',a.created_at
         )
         FROM authority_catalog a JOIN org o ON o.id=a.org
         WHERE ($1='all' OR a.org=$1) AND ($2 OR a.status='active')
           AND ($3::text IS NULL OR a.id=$3)
         ORDER BY a.created_at DESC",
    )
    .bind(&u.org)
    .bind(matches!(
        u.role.as_str(),
        "legal" | "director" | "hr" | "security" | "audit"
    ))
    .bind(id)
    .fetch_all(db)
    .await?)
}
async fn legal_client_view(db: &mut PgConnection, u: &User) -> Result<V> {
    let mandates = scalar::<_, V>(
        "SELECT to_jsonb(m)-'operator' || jsonb_build_object(
            'status',coalesce(p.status,m.stage),
            'note',coalesce(m.comment,p.receipt),
            'submittedBy',m.submitted_by,
            'submittedRole',m.submitted_role,
            'submittedByName',(SELECT se.name FROM employee se WHERE se.org=m.org AND se.login=m.submitted_by LIMIT 1),
            'deptManager',m.dept_manager,
            'managerNote',m.manager_note,
            'managerDecidedAt',m.manager_decided_at,
            'managerComment',m.manager_comment
         )
         FROM mandate_request m LEFT JOIN power p ON m.power=p.id
         WHERE m.org=$1 ORDER BY m.created DESC",
    )
    .bind(&u.org)
    .fetch_all(&mut *db)
    .await?;
    let powers = scalar::<_, V>(
        "SELECT to_jsonb(p)-'xml'-'signature' || jsonb_build_object(
            'syncStatus',o.sync_status,'attempts',coalesce(o.tries,0),
            'nextAttempt',CASE WHEN o.done IS NULL THEN o.due END,'operationId',o.id
         )
         FROM power p
         JOIN mandate_request m ON m.org=p.org AND m.power=p.id
         LEFT JOIN LATERAL (
            SELECT id, sync_status, tries, done, due FROM operation WHERE org=p.org AND object=p.id AND kind IN ('sign','revoke')
            ORDER BY created DESC,done DESC NULLS FIRST LIMIT 1
         ) o ON true
         WHERE p.org=$1 ORDER BY p.created DESC,p.id",
    )
    .bind(&u.org)
    .fetch_all(&mut *db)
    .await?;
    // Expose only minimal identification for holders of mandate requests in this client.
    let holders = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id',e.id,'name',e.name,'job',e.job,'dept',e.dept,'number',e.number,
            'city',e.city,'active',e.active AND (e.fired IS NULL OR e.fired>now()),
            'cert',NULL,'fired',NULL,'canSign',false,'readyToSign',false,'canApprove',false,
            'role','employee','version',e.version,'inn',NULL,'snils',NULL,
            'requisitesStatus','hidden_legal'
         )
         FROM employee e
         WHERE e.org=$1 AND EXISTS(
            SELECT FROM mandate_request m WHERE m.org=e.org AND m.person=e.id
         )
         ORDER BY e.name,e.id",
    )
    .bind(&u.org)
    .fetch_all(&mut *db)
    .await?;
    let fns_mode: String = scalar("SELECT fns_mode FROM org WHERE id=$1")
        .bind(&u.org)
        .fetch_one(&mut *db)
        .await?;
    let basis: Option<String> = scalar(
        "SELECT basis FROM legal_client_link
         WHERE org=$1 AND legal_org=$2 AND legal_department=$3 AND enabled",
    )
    .bind(&u.org)
    .bind(&u.home_org)
    .bind(u.legal_dept.as_deref().unwrap_or_default())
    .fetch_optional(&mut *db)
    .await?;
    let legal_self = json!({
        "id": u.person,
        "name": scalar::<_, String>("SELECT name FROM employed WHERE org=$1 AND id=$2")
            .bind(&u.home_org).bind(&u.person).fetch_optional(&mut *db).await?
            .unwrap_or_else(|| u.person.clone()),
        "job": "Юрист по договору сопровождения",
        "dept": u.legal_dept.clone().unwrap_or_default(),
        "number": u.person,
        "city": null,
        "cert": null,
        "fired": null,
        "active": true,
        "canSign": false,
        "readyToSign": false,
        "canApprove": false,
        "role": "legal",
        "version": 1,
        "inn": null,
        "snils": null,
        "requisitesStatus": "hidden_legal"
    });
    let mut emps = holders.clone();
    emps.push(legal_self);
    Ok(json!({
        "isLegalClientView": true,
        "legalClient": {
            "homeOrg": u.home_org,
            "dept": u.legal_dept,
            "basis": basis
        },
        "admin": {"units": [], "managers": [], "team": [], "accounts": []},
        "workspace": {"dept": "", "mail": [], "files": [], "used": 0, "meetings": [], "chat": []},
        "fnsMode": fns_mode,
        "approvalDone": false,
        "hasContract": false,
        "canFinishShipment": false,
        "isLargeOrg": false,
        "employeeTotal": 0,
        "facets": {"depts": [], "cities": []},
        "mandates": mandates,
        "employees": emps,
        "powers": powers,
        "seals": [],
        "acts": [],
        "requests": [],
        "tasks": [],
        "cases": [],
        "devices": [],
        "tickets": [],
        "equipment": [],
        "people": holders,
        "shipment": {"stage": 0, "stock": 0, "received": null, "act": null},
        "offices": [],
        "myContact": null,
        "hrDocuments": [],
        "pdChanges": [],
        "authorityCatalog": [],
        "alerts": {"items": [], "unread": 0},
        "self": u.person
    }))
}

async fn employee_row_json(db: &mut PgConnection, u: &User, id: &str) -> Result<V> {
    let sql = format!(
        "SELECT jsonb_build_object(
            'id',e.id,'orgId',e.org,'orgCode',o.code,'orgTitle',o.title,
            'name',e.name,'job',e.job,'dept',e.dept,'number',e.number,
            'city',e.city,'managerId',e.manager_id,
            'managerName',m.name,'managerNumber',m.number,'managerJob',m.job,
            'requisitesStatus',e.requisites_status,'sourcePage',e.source_page,
            'cert',e.cert,'fired',e.fired,'active',e.active AND (e.fired IS NULL OR e.fired>now()),
            'status',CASE WHEN NOT (e.active AND (e.fired IS NULL OR e.fired>now())) THEN 'fired' ELSE e.status END,
            'dismissalStage',{DISMISSAL_STAGE_EMP_SQL},
            'leaveReason',e.leave_reason,'leaveUntil',e.leave_until,
            'canSign',c.person IS NOT NULL,'readyToSign',c.signing_power IS NOT NULL,
            'canApprove',a.person IS NOT NULL,'role',e.role,'version',e.version,
            'inn',CASE WHEN $4 OR e.id=$2 THEN e.inn END,
            'snils',CASE WHEN $4 OR e.id=$2 THEN e.snils END)
         FROM employee e
         JOIN org o ON o.id=e.org
         LEFT JOIN employee m ON m.org=e.org AND m.id=e.manager_id
         LEFT JOIN elma_rights c ON c.org=e.org AND c.person=e.id AND c.kind='contract'
         LEFT JOIN elma_rights a ON a.org=e.org AND a.person=e.id AND a.kind='approval'
         WHERE ($1='all' OR e.org=$1) AND e.id=$3"
    );
    let row = scalar::<_, V>(&sql)
        .bind(&u.org)
        .bind(&u.person)
        .bind(id)
        .bind(matches!(u.role.as_str(), "hr" | "security"))
        .fetch_optional(db)
        .await?
        .ok_or_else(missing)?;
    Ok(row)
}

async fn employees_paged(
    db: &mut PgConnection,
    u: &User,
    params: &HashMap<String, String>,
) -> Result<V> {
    let page = params
        .get("page")
        .and_then(|s| s.parse::<i64>().ok())
        .filter(|n| *n >= 1)
        .unwrap_or(1);
    let page_size = params
        .get("pageSize")
        .and_then(|s| s.parse::<i64>().ok())
        .map(|n| n.clamp(1, 100))
        .unwrap_or(25);
    let offset = (page - 1) * page_size;
    let dept = params
        .get("dept")
        .map(String::as_str)
        .filter(|s| !s.is_empty());
    let city = params
        .get("city")
        .map(String::as_str)
        .filter(|s| !s.is_empty());
    let state = params.get("state").map(String::as_str).unwrap_or("all");
    let state_filter = match state {
        "active" | "suspended" | "fired" | "all" => state,
        _ => "all",
    };
    let q_raw = params.get("q").map(|s| s.trim()).filter(|s| !s.is_empty());
    let q_like = q_raw.map(|s| format!("%{s}%"));
    let can_search_inn = matches!(u.role.as_str(), "hr" | "security");

    let sort_expr = match params.get("sort").map(String::as_str).unwrap_or("name") {
        "number" => "e.number",
        "city" => "coalesce(e.city,'')",
        "dept" => "e.dept",
        "job" => "e.job",
        "cert" => "e.cert",
        "state" => "(e.active AND (e.fired IS NULL OR e.fired>now()))",
        _ => "e.name",
    };
    let dir_sql = if params.get("dir").map(String::as_str) == Some("desc") {
        "DESC NULLS LAST"
    } else {
        "ASC NULLS LAST"
    };

    let total_sql = format!(
        "SELECT count(*) FROM employee e
         WHERE ($1='all' OR e.org=$1) AND ($2 OR e.id=$3)
           AND NOT EXISTS(SELECT FROM dismissal c WHERE c.org=e.org AND c.person=e.id AND {COMPLETED_DISMISSAL_SQL})
           AND ($4::text IS NULL OR e.dept=$4)
           AND ($5::text IS NULL OR e.city=$5)
           AND ($6='all'
                OR ($6='active' AND e.active AND e.status='active' AND (e.fired IS NULL OR e.fired>now()))
                OR ($6='suspended' AND e.active AND e.status='suspended' AND (e.fired IS NULL OR e.fired>now()))
                OR ($6='fired' AND NOT (e.active AND (e.fired IS NULL OR e.fired>now()))))
           AND ($7::text IS NULL
                OR e.name ILIKE $7 OR e.job ILIKE $7 OR e.number ILIKE $7
                OR ($8 AND e.inn=$9))"
    );
    let total: i64 = scalar(&total_sql)
        .bind(&u.org)
        .bind(u.staff())
        .bind(&u.person)
        .bind(dept)
        .bind(city)
        .bind(state_filter)
        .bind(&q_like)
        .bind(can_search_inn)
        .bind(q_raw)
        .fetch_one(&mut *db)
        .await?;

    let list_sql = format!(
        "SELECT jsonb_build_object(
            'id',e.id,'orgId',e.org,'orgCode',o.code,'orgTitle',o.title,
            'name',e.name,'job',e.job,'dept',e.dept,'number',e.number,
            'city',e.city,'managerId',e.manager_id,
            'requisitesStatus',e.requisites_status,
            'cert',e.cert,'fired',e.fired,'active',e.active AND (e.fired IS NULL OR e.fired>now()),
            'status',CASE WHEN NOT (e.active AND (e.fired IS NULL OR e.fired>now())) THEN 'fired' ELSE e.status END,
            'dismissalStage',{DISMISSAL_STAGE_EMP_SQL},
            'leaveReason',e.leave_reason,'leaveUntil',e.leave_until,
            'canSign',c.person IS NOT NULL,'readyToSign',c.signing_power IS NOT NULL,
            'canApprove',a.person IS NOT NULL,'role',e.role,'version',e.version,
            'inn',CASE WHEN $8 OR e.id=$3 THEN e.inn END,
            'snils',CASE WHEN $8 OR e.id=$3 THEN e.snils END,
            'powerStatus',(SELECT p.status FROM power p WHERE p.org=e.org AND p.person=e.id
                ORDER BY (p.status IN ('revoked','cancelled')), p.created DESC, p.id LIMIT 1),
            'powerUntil',(SELECT p.until_date FROM power p WHERE p.org=e.org AND p.person=e.id
                ORDER BY (p.status IN ('revoked','cancelled')), p.created DESC, p.id LIMIT 1),
            'sealIds',coalesce((SELECT jsonb_agg(s.id ORDER BY s.id) FROM seal s WHERE s.org=e.org AND s.person=e.id),'[]'::jsonb))
         FROM employee e
         JOIN org o ON o.id=e.org
         LEFT JOIN elma_rights c ON c.org=e.org AND c.person=e.id AND c.kind='contract'
         LEFT JOIN elma_rights a ON a.org=e.org AND a.person=e.id AND a.kind='approval'
         WHERE ($1='all' OR e.org=$1) AND ($2 OR e.id=$3)
           AND NOT EXISTS(SELECT FROM dismissal c WHERE c.org=e.org AND c.person=e.id AND {COMPLETED_DISMISSAL_SQL})
           AND ($4::text IS NULL OR e.dept=$4)
           AND ($5::text IS NULL OR e.city=$5)
           AND ($6='all'
                OR ($6='active' AND e.active AND e.status='active' AND (e.fired IS NULL OR e.fired>now()))
                OR ($6='suspended' AND e.active AND e.status='suspended' AND (e.fired IS NULL OR e.fired>now()))
                OR ($6='fired' AND NOT (e.active AND (e.fired IS NULL OR e.fired>now()))))
           AND ($7::text IS NULL
                OR e.name ILIKE $7 OR e.job ILIKE $7 OR e.number ILIKE $7
                OR ($8 AND e.inn=$9))
         ORDER BY {sort_expr} {dir_sql}, e.id ASC
         LIMIT $10 OFFSET $11"
    );
    let items = scalar::<_, V>(&list_sql)
        .bind(&u.org)
        .bind(u.staff())
        .bind(&u.person)
        .bind(dept)
        .bind(city)
        .bind(state_filter)
        .bind(&q_like)
        .bind(can_search_inn)
        .bind(q_raw)
        .bind(page_size)
        .bind(offset)
        .fetch_all(db)
        .await?;

    Ok(json!({
        "items": items,
        "total": total,
        "page": page,
        "pageSize": page_size
    }))
}

async fn people_search(
    db: &mut PgConnection,
    u: &User,
    params: &HashMap<String, String>,
) -> Result<V> {
    let limit = params
        .get("limit")
        .and_then(|s| s.parse::<i64>().ok())
        .map(|n| n.clamp(1, 100))
        .unwrap_or(30);
    let offset = params
        .get("offset")
        .and_then(|s| s.parse::<i64>().ok())
        .filter(|n| *n >= 0)
        .unwrap_or(0);
    let dept = params
        .get("dept")
        .map(String::as_str)
        .filter(|s| !s.is_empty());
    let q_like = params
        .get("q")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));
    let total_sql = format!(
        "SELECT count(*) FROM employed e
         WHERE e.org=$1
           AND NOT EXISTS(SELECT FROM dismissal c WHERE c.org=e.org AND c.person=e.id AND {COMPLETED_DISMISSAL_SQL})
           AND ($2::text IS NULL OR e.dept=$2)
           AND ($3::text IS NULL OR e.name ILIKE $3 OR e.number ILIKE $3 OR e.job ILIKE $3)"
    );
    let total: i64 = scalar(&total_sql)
        .bind(&u.org)
        .bind(dept)
        .bind(&q_like)
        .fetch_one(&mut *db)
        .await?;
    let items_sql = format!(
        "SELECT jsonb_build_object('id',e.id,'name',e.name,'job',e.job,'dept',e.dept,'city',e.city,'number',e.number)
         FROM employed e
         WHERE e.org=$1
           AND NOT EXISTS(SELECT FROM dismissal c WHERE c.org=e.org AND c.person=e.id AND {COMPLETED_DISMISSAL_SQL})
           AND ($2::text IS NULL OR e.dept=$2)
           AND ($3::text IS NULL OR e.name ILIKE $3 OR e.number ILIKE $3 OR e.job ILIKE $3)
         ORDER BY e.name, e.id
         LIMIT $4 OFFSET $5"
    );
    let items = scalar::<_, V>(&items_sql)
        .bind(&u.org)
        .bind(dept)
        .bind(&q_like)
        .bind(limit)
        .bind(offset)
        .fetch_all(db)
        .await?;
    Ok(json!({ "items": items, "total": total, "limit": limit, "offset": offset }))
}

async fn view(db: &mut PgConnection, u: &User) -> Result<V> {
    if u.via_legal_link {
        return legal_client_view(db, u).await;
    }
    let employee_total: i64 = scalar("SELECT count(*) FROM employee WHERE ($1='all' OR org=$1)")
        .bind(&u.org)
        .fetch_one(&mut *db)
        .await?;
    let is_large = employee_total > 100;
    let (fns_mode, has_contract, can_finish_shipment): (String, bool, bool) = if u.all_orgs {
        let fm: String = scalar(
            "SELECT CASE
                WHEN EXISTS(SELECT FROM org WHERE fns_mode='lost') THEN 'lost'
                WHEN EXISTS(SELECT FROM org WHERE fns_mode='offline') THEN 'offline'
                ELSE 'online'
             END",
        )
        .fetch_one(&mut *db)
        .await?;
        (fm, false, false)
    } else {
        let org_meta = q("SELECT fns_mode, can_finish_shipment,
                    EXISTS(SELECT FROM elma_document WHERE org=o.id AND kind='contract') AS has_contract
             FROM org o WHERE o.id=$1")
        .bind(&u.org)
        .fetch_one(&mut *db)
        .await?;
        (
            org_meta.get("fns_mode"),
            org_meta.get("has_contract"),
            org_meta.get("can_finish_shipment"),
        )
    };
    let depts: Vec<String> =
        scalar("SELECT DISTINCT name FROM department WHERE ($1='all' OR org=$1) ORDER BY name")
            .bind(&u.org)
            .fetch_all(&mut *db)
            .await?;
    let cities: Vec<String> = scalar(
        "SELECT DISTINCT city FROM employee WHERE ($1='all' OR org=$1) AND city IS NOT NULL ORDER BY city",
    )
    .bind(&u.org)
    .fetch_all(&mut *db)
    .await?;

    let is_manager = u.role == "manager";
    let can_see_holder_info = matches!(
        u.role.as_str(),
        "legal" | "director" | "manager" | "hr" | "security"
    );
    let mandates = scalar::<_, V>(
        "SELECT to_jsonb(m)-'operator' || jsonb_build_object(
            'orgId',m.org,'orgCode',o.code,'orgTitle',o.title,
            'status',coalesce(p.status,m.stage),
            'note',coalesce(m.comment,p.receipt),
            'submittedBy',m.submitted_by,
            'submittedRole',m.submitted_role,
            'submittedByName',(SELECT se.name FROM employee se WHERE se.org=m.org AND se.login=m.submitted_by LIMIT 1),
            'deptManager',m.dept_manager,
            'managerNote',m.manager_note,
            'managerDecidedAt',m.manager_decided_at,
            'managerComment',m.manager_comment,
            'holderInfo',CASE WHEN $6 THEN (
                SELECT jsonb_build_object(
                    'name', he.name,
                    'orgTitle', o.title,
                    'job', he.job,
                    'dept', he.dept,
                    'managerName', (SELECT mgr.name FROM employee mgr WHERE mgr.org=he.org AND mgr.id=he.manager_id),
                    'workEmail', (SELECT nc.mailbox FROM notice_contact nc WHERE nc.person=he.id AND nc.disabled_at IS NULL),
                    'workPhone', (SELECT nc.phone FROM notice_contact nc WHERE nc.person=he.id AND nc.disabled_at IS NULL),
                    'activePowersCount', (SELECT count(*) FROM power hp WHERE hp.org=he.org AND hp.person=he.id AND hp.status='active' AND hp.until_date>=current_date),
                    'revokedPowersCount', (SELECT count(*) FROM power hp WHERE hp.org=he.org AND hp.person=he.id AND hp.status IN ('revoked','cancelled')),
                    'certUntil', he.cert
                )
                FROM employee he WHERE he.org=m.org AND he.id=m.person
            ) END
         )
         FROM mandate_request m
         JOIN org o ON o.id=m.org
         LEFT JOIN power p ON m.power=p.id
         WHERE ($1='all' OR m.org=$1) AND (
            m.person=$2
            OR m.submitted_by=$4
            OR $3
            OR ($5 AND (
                EXISTS(SELECT FROM employee_supervisor s WHERE s.org=m.org AND s.supervisor=$2 AND s.person=m.person)
                OR EXISTS(SELECT FROM employee target JOIN employee mgr ON mgr.org=target.org
                          WHERE target.org=m.org AND target.id=m.person AND mgr.id=$2 AND target.dept=mgr.dept)
            ))
         )
         ORDER BY m.created DESC",
    )
    .bind(&u.org)
    .bind(&u.person)
    .bind(u.staff() || u.role == "legal")
    .bind(&u.login)
    .bind(is_manager)
    .bind(can_see_holder_info)
    .fetch_all(&mut *db)
    .await?;
    let emp = if is_large {
        let emp_sql = format!(
            "SELECT jsonb_build_object(
                'id',e.id,'orgId',e.org,'orgCode',o.code,'orgTitle',o.title,
                'name',e.name,'job',e.job,'dept',e.dept,'number',e.number,
                'city',e.city,'managerId',e.manager_id,
                'managerName',m.name,'managerNumber',m.number,'managerJob',m.job,
                'requisitesStatus',e.requisites_status,
                'cert',e.cert,'fired',e.fired,'active',e.active AND (e.fired IS NULL OR e.fired>now()),
                'status',CASE WHEN NOT (e.active AND (e.fired IS NULL OR e.fired>now())) THEN 'fired' ELSE e.status END,
                'dismissalStage',{DISMISSAL_STAGE_EMP_SQL},
                'leaveReason',e.leave_reason,'leaveUntil',e.leave_until,
                'canSign',c.person IS NOT NULL,'readyToSign',c.signing_power IS NOT NULL,
                'canApprove',a.person IS NOT NULL,'role',e.role,'version',e.version,
                'inn',CASE WHEN $4 OR e.id=$2 THEN e.inn END,
                'snils',CASE WHEN $4 OR e.id=$2 THEN e.snils END)
             FROM employee e
             JOIN org o ON o.id=e.org
             LEFT JOIN employee m ON m.org=e.org AND m.id=e.manager_id
             LEFT JOIN elma_rights c ON c.org=e.org AND c.person=e.id AND c.kind='contract'
             LEFT JOIN elma_rights a ON a.org=e.org AND a.person=e.id AND a.kind='approval'
             WHERE ($1='all' OR e.org=$1)
               AND NOT EXISTS(SELECT FROM dismissal c WHERE c.org=e.org AND c.person=e.id AND {COMPLETED_DISMISSAL_SQL})
               AND (
                e.id=$2
                OR ($3 AND (
                    e.id IN (SELECT person FROM mandate_request WHERE ($1='all' OR org=$1))
                    OR e.id IN (SELECT person FROM power WHERE ($1='all' OR org=$1))
                    OR e.id IN (SELECT person FROM seal WHERE ($1='all' OR org=$1) AND person IS NOT NULL)
                    OR e.id IN (SELECT person FROM request WHERE ($1='all' OR org=$1))
                    OR e.id IN (SELECT person FROM task WHERE ($1='all' OR org=$1))
                    OR e.id IN (SELECT person FROM dismissal WHERE ($1='all' OR org=$1))
                    OR e.id IN (SELECT person FROM equipment WHERE ($1='all' OR org=$1) AND person IS NOT NULL)
                    OR e.id IN (SELECT person FROM ticket WHERE ($1='all' OR org=$1))
                    OR e.id IN (SELECT manager FROM department WHERE ($1='all' OR org=$1) AND manager IS NOT NULL)
                ))
             )
             ORDER BY e.fired NULLS FIRST,e.name,e.id
             LIMIT 200"
        );
        scalar::<_, V>(&emp_sql)
            .bind(&u.org)
            .bind(&u.person)
            .bind(u.staff())
            .bind(matches!(u.role.as_str(), "hr" | "security"))
            .fetch_all(&mut *db)
            .await?
    } else {
        let emp_sql = format!(
            "SELECT jsonb_build_object(
                'id',e.id,'orgId',e.org,'orgCode',o.code,'orgTitle',o.title,
                'name',e.name,'job',e.job,'dept',e.dept,'number',e.number,
                'city',e.city,'managerId',e.manager_id,
                'managerName',m.name,'managerNumber',m.number,'managerJob',m.job,
                'requisitesStatus',e.requisites_status,
                'cert',e.cert,'fired',e.fired,'active',e.active AND (e.fired IS NULL OR e.fired>now()),
                'status',CASE WHEN NOT (e.active AND (e.fired IS NULL OR e.fired>now())) THEN 'fired' ELSE e.status END,
                'dismissalStage',{DISMISSAL_STAGE_EMP_SQL},
                'leaveReason',e.leave_reason,'leaveUntil',e.leave_until,
                'canSign',c.person IS NOT NULL,'readyToSign',c.signing_power IS NOT NULL,
                'canApprove',a.person IS NOT NULL,'role',e.role,'version',e.version,
                'inn',CASE WHEN $4 OR e.id=$2 THEN e.inn END,
                'snils',CASE WHEN $4 OR e.id=$2 THEN e.snils END)
             FROM employee e
             JOIN org o ON o.id=e.org
             LEFT JOIN employee m ON m.org=e.org AND m.id=e.manager_id
             LEFT JOIN elma_rights c ON c.org=e.org AND c.person=e.id AND c.kind='contract'
             LEFT JOIN elma_rights a ON a.org=e.org AND a.person=e.id AND a.kind='approval'
             WHERE ($1='all' OR e.org=$1)
               AND NOT EXISTS(SELECT FROM dismissal c WHERE c.org=e.org AND c.person=e.id AND {COMPLETED_DISMISSAL_SQL})
               AND ($3 OR e.id=$2)
             ORDER BY e.fired NULLS FIRST,e.name,e.id"
        );
        scalar::<_, V>(&emp_sql)
            .bind(&u.org)
            .bind(&u.person)
            .bind(u.staff())
            .bind(matches!(u.role.as_str(), "hr" | "security"))
            .fetch_all(&mut *db)
            .await?
    };
    let approval_done: bool = scalar(
        "SELECT EXISTS(SELECT FROM elma_rights WHERE org=$1 AND person=$2
         AND kind='approval' AND approved_at IS NOT NULL)",
    )
    .bind(&u.home_org)
    .bind(&u.person)
    .fetch_one(&mut *db)
    .await?;
    let powers = scalar::<_, V>(
        "SELECT to_jsonb(p)-'xml'-'signature' ||
           jsonb_build_object(
             'orgId',p.org,'orgCode',org_t.code,'orgTitle',org_t.title,
             'signature', CASE WHEN $4 THEN p.signature END,
             'syncStatus',o.sync_status, 'attempts',coalesce(o.tries,0),
             'nextAttempt',CASE WHEN o.done IS NULL THEN o.due END,
             'waitingSeconds',CASE WHEN o.done IS NULL THEN greatest(0, extract(epoch from now()-o.created))::bigint END,
             'operationId',o.id,
             'renewalConfirmedAt',p.renewal_confirmed_at,
             'renewalConfirmedBy',p.renewal_confirmed_by,
             'holderDismissed',EXISTS(SELECT FROM dismissal d WHERE d.org=p.org AND d.person=p.person AND d.cancelled IS NULL AND d.corrected IS NULL),
             'holderDismissalOrder',(SELECT d.order_no FROM dismissal d WHERE d.org=p.org AND d.person=p.person AND d.cancelled IS NULL AND d.corrected IS NULL ORDER BY d.created DESC LIMIT 1),
             'revokeRequestedAt',p.revoke_requested_at,
             'revokeRequestedBy',p.revoke_requested_by,
             'revokeRequestedReason',p.revoke_requested_reason)
         FROM power p
         JOIN org org_t ON org_t.id=p.org
         LEFT JOIN LATERAL (
             SELECT id, sync_status, tries, done, due, created FROM operation WHERE org=p.org AND object=p.id AND kind IN ('sign','revoke')
             ORDER BY created DESC,done DESC NULLS FIRST LIMIT 1
         ) o ON true
         WHERE ($1='all' OR p.org=$1)
           AND p.status NOT IN ('revoked','cancelled')
           AND (
             $3
             OR p.person=$2
             OR ($5 AND (
                 EXISTS(SELECT FROM employee_supervisor s WHERE s.org=p.org AND s.supervisor=$2 AND s.person=p.person)
                 OR EXISTS(SELECT FROM employee target JOIN employee mgr ON mgr.org=target.org
                           WHERE target.org=p.org AND target.id=p.person AND mgr.id=$2 AND target.dept=mgr.dept)
             ))
           )
         ORDER BY p.created DESC,p.id",
    )
    .bind(&u.org)
    .bind(&u.person)
    .bind(u.staff())
    .bind(u.role == "security")
    .bind(is_manager)
    .fetch_all(&mut *db)
    .await?;
    let seals = fetch_seals(db, u, None).await?;
    let acts = fetch_acts(db, u, None).await?;
    let requests = fetch_requests(db, u, None).await?;
    let tasks = fetch_tasks(db, u, None).await?;
    let cases_sql = format!(
        "SELECT to_jsonb(c) || jsonb_build_object(
            'orgId',c.org,'orgCode',org_t.code,'orgTitle',org_t.title,
            'order',c.order_no,'cancelledBy',c.cancelled_by,'cancelReason',c.cancel_reason,
            'correctedAt',c.corrected,'correctionStatus',r.status,'correctionNo',r.number,
            'correctionReason',CASE WHEN $3 THEN r.reason END,
            'correctionComment',CASE WHEN $3 THEN r.comment END,
            'replacementProfile',CASE WHEN $4 THEN r.replacement_profile END,
            'directorApprovedAt',c.director_approved_at,
            'directorApprovedBy',c.director_approved_by,
            'directorRejectedAt',c.director_rejected_at,
            'directorRejectedBy',c.director_rejected_by,
            'directorRejectReason',c.director_reject_reason,
            'stage',CASE
                WHEN c.cancelled IS NOT NULL THEN 'cancelled'
                WHEN c.corrected IS NOT NULL THEN 'corrected'
                WHEN {COMPLETED_DISMISSAL_SQL} THEN 'completed'
                WHEN c.director_approved_at IS NULL THEN 'awaiting_director'
                WHEN c.effective > now() THEN 'scheduled'
                ELSE 'in_progress'
            END,
            'pending',c.cancelled IS NULL AND c.corrected IS NULL AND (
                c.director_approved_at IS NULL
                OR c.effective>now()
                OR EXISTS(SELECT FROM task t WHERE t.case_id=c.id AND t.closed IS NULL)
                OR EXISTS(SELECT FROM power p WHERE p.org=c.org AND p.person=c.person AND p.status IN('registering','revoking'))
            ),
            'mail',pr.mail_state,
            'counterpartyTotal',pr.cp_total,
            'counterpartySent',(SELECT count(*) FROM counterparty_notice cn WHERE cn.org=c.org AND cn.case_id=c.id AND cn.status IN ('sent','confirmed')),
            'counterpartyCriticalPending',(SELECT count(*) FROM counterparty_notice cn JOIN counterparty cp ON cp.id=cn.counterparty_id WHERE cn.org=c.org AND cn.case_id=c.id AND cn.status='pending' AND cp.criticality='high'),
            'counterpartyLastAt',(SELECT max(cn.notified_at) FROM counterparty_notice cn WHERE cn.org=c.org AND cn.case_id=c.id),
            'rpaTaskId',(SELECT t.id FROM task t WHERE t.org=c.org AND t.case_id=c.id AND t.kind='revoke_automation' LIMIT 1),
            'rpaDone',(SELECT t.closed IS NOT NULL FROM task t WHERE t.org=c.org AND t.case_id=c.id AND t.kind='revoke_automation' LIMIT 1),
            'securityConfirmedAt',c.security_confirmed_at,
            'securityConfirmedBy',c.security_confirmed_by,
            'hasIssue',({HAS_DISMISSAL_ISSUE_SQL}),
            'formType',c.form_type,
            'ackStatus',c.ack_status,
            'ackNote',c.ack_note,
            'ackAt',c.ack_at,
            'orderScanRef',c.order_scan_ref,
            'originalLocation',c.original_location,
            'paperPowersReturned',c.paper_powers_returned,
            'progress',jsonb_build_object(
                'powersTotal',pr.powers_total,
                'powersDone',pr.powers_done,
                'sealsTotal',pr.seals_total,
                'sealsDone',pr.seals_done,
                'equipmentTotal',pr.equipment_total,
                'equipmentDone',pr.equipment_done,
                'rpaTotal',pr.rpa_total,
                'rpaDone',pr.rpa_done,
                'counterpartyTotal',pr.cp_total,
                'counterpartyDone',pr.cp_done,
                'mailDone',pr.mail_done,
                'mailState',pr.mail_state,
                'securityConfirmed',c.security_confirmed_at IS NOT NULL,
                'percent',LEAST(100, round(
                    100.0 * (
                        (CASE WHEN c.director_approved_at IS NOT NULL THEN 1 ELSE 0 END)
                        + pr.powers_done + pr.seals_done + pr.equipment_done
                        + pr.rpa_done + pr.cp_done
                        + (CASE WHEN pr.mail_done THEN 1 ELSE 0 END)
                        + (CASE WHEN c.security_confirmed_at IS NOT NULL THEN 1 ELSE 0 END)
                    ) / GREATEST(1,
                        3 + pr.powers_total + pr.seals_total + pr.equipment_total
                        + pr.rpa_total + pr.cp_total
                    )
                )::int)
            ))
         FROM dismissal c
         JOIN org org_t ON org_t.id=c.org
         LEFT JOIN LATERAL (
            SELECT status, number, reason, comment, replacement_profile FROM correction WHERE case_id=c.id ORDER BY id DESC LIMIT 1
         ) r ON true
         LEFT JOIN LATERAL (
            SELECT
                (SELECT count(*) FROM task t WHERE t.case_id=c.id AND t.kind='revoke') AS powers_total,
                (SELECT count(*) FROM task t WHERE t.case_id=c.id AND t.kind='revoke' AND t.closed IS NOT NULL) AS powers_done,
                (SELECT count(*) FROM task t WHERE t.case_id=c.id AND t.kind='receive') AS seals_total,
                (SELECT count(*) FROM task t WHERE t.case_id=c.id AND t.kind='receive' AND t.closed IS NOT NULL) AS seals_done,
                (SELECT count(*) FROM task t WHERE t.case_id=c.id AND t.kind='return') AS equipment_total,
                (SELECT count(*) FROM task t WHERE t.case_id=c.id AND t.kind='return' AND t.closed IS NOT NULL) AS equipment_done,
                (SELECT count(*) FROM task t WHERE t.case_id=c.id AND t.kind='revoke_automation') AS rpa_total,
                (SELECT count(*) FROM task t WHERE t.case_id=c.id AND t.kind='revoke_automation' AND t.closed IS NOT NULL) AS rpa_done,
                (SELECT count(*) FROM counterparty_notice cn WHERE cn.org=c.org AND cn.case_id=c.id) AS cp_total,
                (SELECT count(*) FROM counterparty_notice cn WHERE cn.org=c.org AND cn.case_id=c.id AND cn.status IN ('sent','confirmed','skipped')) AS cp_done,
                EXISTS(SELECT FROM operation o WHERE o.case_id=c.id AND o.kind='mail' AND o.done IS NOT NULL) AS mail_done,
                (SELECT o.result FROM operation o WHERE o.case_id=c.id AND o.kind='mail' LIMIT 1) AS mail_state
         ) pr ON true
         WHERE ($1='all' OR c.org=$1)
           AND ($3 OR c.person=$2 OR ($5 AND c.director_approved_at IS NULL AND c.cancelled IS NULL AND c.corrected IS NULL))
           AND NOT ({COMPLETED_DISMISSAL_SQL})
         ORDER BY c.created DESC"
    );
    let cases = scalar::<_, V>(&cases_sql)
        .bind(&u.org)
        .bind(&u.person)
        .bind(matches!(u.role.as_str(), "security" | "hr" | "audit"))
        .bind(matches!(u.role.as_str(), "security" | "hr"))
        .bind(u.role == "director")
        .fetch_all(&mut *db)
        .await?;
    let devices = if matches!(u.role.as_str(), "security" | "sysadmin") {
        scalar::<_,V>("select jsonb_build_object('profile',d.profile,'name',e.name,'ip',d.ip,'revoked',d.revoked,'checked',d.checked,'connected',d.confirmed,
         'orgId',e.org,'orgCode',o.code,'orgTitle',o.title,
         'manageable',d.login<>$2 AND ($3 OR NOT EXISTS(
           SELECT FROM employed other WHERE other.login=d.login AND other.org<>e.org)),
         'stale',d.checked is null or d.checked<now()-interval '10 seconds')
         from device d join employee e using(login) join org o on o.id=e.org
         where ($1='all' OR e.org=$1) and not d.reserve order by e.name").bind(&u.org).bind(&u.login).bind(u.role=="security").fetch_all(&mut *db).await?
    } else {
        vec![]
    };
    let tickets = scalar::<_, V>(
        "select to_jsonb(t) || jsonb_build_object('orgId',t.org,'orgCode',o.code,'orgTitle',o.title)
         from ticket t join org o on o.id=t.org where ($1='all' OR t.org=$1) and (t.person=$2 or $3) order by t.created desc",
    )
    .bind(&u.org)
    .bind(&u.person)
    .bind(u.role == "it")
    .fetch_all(&mut *db)
    .await?;
    let equipment =
        scalar::<_, V>("select to_jsonb(t) || jsonb_build_object('orgId',t.org,'orgCode',o.code,'orgTitle',o.title)
         from equipment t join org o on o.id=t.org where ($1='all' OR t.org=$1) and (t.person=$2 or $3)")
            .bind(&u.org)
            .bind(&u.person)
            .bind(u.role == "it" || u.role == "hr")
            .fetch_all(&mut *db)
            .await?;
    let people = if is_large {
        let people_sql = format!(
            "SELECT jsonb_build_object('id',e.id,'orgId',e.org,'orgCode',o.code,'name',e.name,'job',e.job,'dept',e.dept,'city',e.city,'number',e.number)
             FROM employed e JOIN org o ON o.id=e.org
             WHERE ($1='all' OR e.org=$1)
               AND NOT EXISTS(SELECT FROM dismissal c WHERE c.org=e.org AND c.person=e.id AND {COMPLETED_DISMISSAL_SQL})
               AND (
                e.id=$2
                OR e.id IN (SELECT manager FROM department WHERE ($1='all' OR org=$1) AND manager IS NOT NULL)
                OR e.id IN (SELECT person FROM mandate_request WHERE ($1='all' OR org=$1))
                OR e.id IN (SELECT person FROM power WHERE ($1='all' OR org=$1))
                OR e.id IN (SELECT person FROM seal WHERE ($1='all' OR org=$1) AND person IS NOT NULL)
             )
             ORDER BY e.name, e.id LIMIT 150"
        );
        scalar::<_, V>(&people_sql)
            .bind(&u.org)
            .bind(&u.person)
            .fetch_all(&mut *db)
            .await?
    } else {
        let people_sql = format!(
            "SELECT jsonb_build_object('id',e.id,'orgId',e.org,'orgCode',o.code,'name',e.name,'job',e.job,'dept',e.dept,'city',e.city,'number',e.number)
             FROM employed e JOIN org o ON o.id=e.org
             WHERE ($1='all' OR e.org=$1)
               AND NOT EXISTS(SELECT FROM dismissal c WHERE c.org=e.org AND c.person=e.id AND {COMPLETED_DISMISSAL_SQL})
             ORDER BY e.name, e.id"
        );
        scalar::<_, V>(&people_sql)
            .bind(&u.org)
            .fetch_all(&mut *db)
            .await?
    };
    let shipment: V = scalar("select to_jsonb(s)-'signer'-'power' from shipment s")
        .fetch_one(&mut *db)
        .await?;
    let offices = if u.role == "security" {
        scalar::<_, V>("SELECT to_jsonb(o) FROM org o ORDER BY o.code NULLS LAST, o.title")
            .fetch_all(&mut *db)
            .await?
    } else {
        vec![]
    };
    let mut mandate_templates: Vec<V> = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id', 'route-' || coalesce(o.code, 'org'),
            'title', coalesce(l.subject, 'Типовое поручение организации'),
            'scope', CASE WHEN o.code='ПЛ' THEN 'Подписать в ЭДО один акт монтажа по заказу к договору' ELSE 'Действовать по поручению: ' || coalesce(l.subject, 'согласованный документ') END,
            'exclusions', coalesce(l.exclusions, 'Без изменения цены, приёма оплаты и передоверия'),
            'days', 30
         )
         FROM legal_client_link l JOIN org o ON o.id=l.org
         WHERE l.org=$1 AND l.enabled
         LIMIT 5",
    )
    .bind(&u.org)
    .fetch_all(&mut *db)
    .await?;
    mandate_templates.push(json!({
        "id": "contract",
        "title": "Договор поставки",
        "scope": "Договоры поставки",
        "exclusions": "Без передоверия и изменения кредитного лимита",
        "days": 90
    }));
    mandate_templates.push(json!({
        "id": "receipt",
        "title": "Получение товара по накладной",
        "scope": "Получение товара по накладной",
        "exclusions": "Без подписания финансовых обязательств и передоверия",
        "days": 30
    }));
    let summary: V = scalar(
        "SELECT jsonb_build_object(
            'awaitingSign', (SELECT count(*) FROM power WHERE ($1='all' OR org=$1) AND status='draft'),
            'waitingFns', (SELECT count(*) FROM power WHERE ($1='all' OR org=$1) AND status IN ('registering','revoking')),
            'activePowers', (SELECT count(*) FROM power WHERE ($1='all' OR org=$1) AND status='active' AND until_date>=current_date),
            'expiring30', (SELECT count(*) FROM power WHERE ($1='all' OR org=$1) AND status='active' AND until_date BETWEEN current_date AND current_date+30),
            'expiring7', (SELECT count(*) FROM power WHERE ($1='all' OR org=$1) AND status='active' AND until_date BETWEEN current_date AND current_date+7),
            'expiringCerts30', (SELECT count(*) FROM employee WHERE ($1='all' OR org=$1) AND active AND status='active' AND cert BETWEEN current_date AND current_date+30),
            'suspendedStaff', (SELECT count(*) FROM employee WHERE ($1='all' OR org=$1) AND active AND status='suspended'),
            'openTasks', (SELECT count(*) FROM task WHERE ($1='all' OR org=$1) AND closed IS NULL),
            'pendingNotices', (SELECT count(*) FROM operation WHERE ($1='all' OR org=$1) AND kind='mail' AND handed_at IS NULL AND (done IS NULL OR result IN ('Нужно вручить лично','Отправлено учебное SMS'))),
            'criticalCounterpartiesPending', (SELECT count(*) FROM counterparty_notice n JOIN counterparty cp ON cp.id=n.counterparty_id AND cp.org=n.org WHERE ($1='all' OR n.org=$1) AND n.status='pending' AND cp.criticality='high'),
            'openRpaTasks', (SELECT count(*) FROM task WHERE ($1='all' OR org=$1) AND kind='revoke_automation' AND closed IS NULL),
            'unconfirmedVpn', (SELECT count(*) FROM device d JOIN employee e USING(login) WHERE ($1='all' OR e.org=$1) AND NOT d.reserve AND (d.checked IS NULL OR d.checked<now()-interval '10 seconds' OR (d.revoked IS NOT NULL AND d.confirmed))),
            'fnsIncidents', (SELECT count(*) FROM fns_incident i JOIN operation o ON o.id=i.operation_id WHERE ($1='all' OR o.org=$1) AND i.resolved IS NULL)
        )",
    )
    .bind(&u.org)
    .fetch_one(&mut *db)
    .await?;
    let my_contact: Option<V> = scalar(
        "SELECT jsonb_build_object('email', mailbox, 'phone', phone, 'verifiedAt', verified_at)
         FROM notice_contact WHERE person=$1 AND disabled_at IS NULL",
    )
    .bind(&u.person)
    .fetch_optional(&mut *db)
    .await?;
    let alerts_items = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id', n.id, 'orgId', n.org, 'orgCode', o.code, 'orgTitle', o.title,
            'title', n.title, 'body', n.body, 'kind', n.kind,
            'linkTab', n.link_tab, 'linkId', n.link_id, 'createdAt', n.created_at,
            'read', EXISTS(SELECT FROM portal_notice_read r WHERE r.login=$4 AND r.notice_id=n.id)
         )
         FROM portal_notice n JOIN org o ON o.id=n.org
         WHERE ($1='all' OR n.org=$1)
           AND n.created_at >= now() - interval '48 hours'
           AND (n.recipient_person=$2 OR n.recipient_role=$3)
         ORDER BY n.created_at DESC, n.id DESC
         LIMIT 60",
    )
    .bind(&u.org)
    .bind(&u.person)
    .bind(&u.role)
    .bind(&u.login)
    .fetch_all(&mut *db)
    .await?;
    let alerts_unread = alerts_items.iter().filter(|x| x["read"] == false).count();
    let hr_docs = fetch_hr_documents(db, u, None).await?;
    let pd_changes = fetch_pd_changes(db, u, None).await?;
    let authority_catalog = fetch_authority_catalog(db, u, None).await?;
    Ok(json!({
        "isLegalClientView": false,
        "isLargeOrg": is_large,
        "employeeTotal": employee_total,
        "hasContract": has_contract,
        "canFinishShipment": can_finish_shipment,
        "facets": {"depts": depts, "cities": cities},
        "summary": summary,
        "mandateTemplates": mandate_templates,
        "admin":admin::view(db,u).await?,
        "workspace":workspace::view(db,u).await?,
        "fnsMode":fns_mode,
        "approvalDone":approval_done,
        "mandates":mandates,
        "employees":emp,
        "powers":powers,
        "seals":seals,
        "acts":acts,
        "requests":requests,
        "tasks":tasks,
        "cases":cases,
        "devices":devices,
        "tickets":tickets,
        "equipment":equipment,
        "people":people,
        "shipment":shipment,
        "offices":offices,
        "myContact":my_contact,
        "hrDocuments":hr_docs,
        "pdChanges":pd_changes,
        "authorityCatalog":authority_catalog,
        "alerts": {"items": alerts_items, "unread": alerts_unread},
        "self":u.person
    }))
}
fn cursor(params: &HashMap<String, String>) -> Result<Option<i64>> {
    params
        .get("before")
        .map(|v| v.parse::<i64>().ok().filter(|n| *n > 0).ok_or_else(invalid))
        .transpose()
}

fn log_object(id: Option<&String>) -> String {
    id.and_then(|s| s.parse::<i64>().ok())
        .filter(|n| *n > 0)
        .map(|n| n.to_string())
        .unwrap_or_else(|| "Журнал событий".into())
}

// No body extractor and no write permission check: this handler never mutates
// the log entry. An authenticated attempt is recorded even without a CSRF token.
pub async fn deny_log_change(
    State(pool): State<PgPool>,
    h: HeaderMap,
    method: axum::http::Method,
    Path(params): Path<HashMap<String, String>>,
) -> Result<Response> {
    let mut db = pool.acquire().await?;
    let org = params.get("org").ok_or_else(missing)?;
    match user(&mut db, &h, org, false).await {
        Ok(u) => {
            let action = if method == axum::http::Method::DELETE {
                "Попытка удаления из журнала"
            } else {
                "Попытка изменения журнала"
            };
            audit(
                &mut db,
                org,
                &u.login,
                action,
                &log_object(params.get("id")),
            )
            .await?;
        }
        Err(err) if err.0 >= 500 => return Err(err),
        Err(_) => {}
    }
    let allow = if params.contains_key("id") {
        ""
    } else {
        "GET, HEAD"
    };
    Ok((StatusCode::METHOD_NOT_ALLOWED, [("allow", allow)]).into_response())
}

pub async fn security_report(
    State(pool): State<PgPool>,
    h: HeaderMap,
    Path(org): Path<String>,
) -> Result<Json<V>> {
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, false).await?;
    if u.via_legal_link || !matches!(u.role.as_str(), "security" | "audit") {
        let audit_org = if u.all_orgs { &u.home_org } else { &org };
        audit(&mut tx, audit_org, &u.login, "Отказ в доступе", "Отчёт ИБ").await?;
        tx.commit().await?;
        return Err(denied());
    }
    tenant_or_all(&mut tx, &u).await?;
    let (org_title, org_code, org_hq, fns_mode_rep, dataset_rep): (
        String,
        Option<String>,
        Option<String>,
        String,
        String,
    ) = if u.all_orgs {
        let fm: String = scalar(
            "SELECT CASE
                    WHEN EXISTS(SELECT FROM org WHERE fns_mode='lost') THEN 'lost'
                    WHEN EXISTS(SELECT FROM org WHERE fns_mode='offline') THEN 'offline'
                    ELSE 'online'
                 END",
        )
        .fetch_one(&mut *tx)
        .await?;
        (
            "Все компании холдинга".into(),
            Some("ВСЕ".into()),
            Some("Холдинг".into()),
            fm,
            "meridian".into(),
        )
    } else {
        let meta = q("SELECT title, code, hq, fns_mode, dataset FROM org WHERE id=$1")
            .bind(&org)
            .fetch_one(&mut *tx)
            .await?;
        (
            meta.get("title"),
            meta.get("code"),
            meta.get("hq"),
            meta.get("fns_mode"),
            meta.get("dataset"),
        )
    };
    let summary: V = scalar(
        "SELECT jsonb_build_object(
            'employeesTotal', (SELECT count(*) FROM employee WHERE ($1='all' OR org=$1)),
            'employeesActive', (SELECT count(*) FROM employee WHERE ($1='all' OR org=$1) AND active AND status='active' AND (fired IS NULL OR fired>now())),
            'employeesSuspended', (SELECT count(*) FROM employee WHERE ($1='all' OR org=$1) AND active AND status='suspended'),
            'employeesFired', (SELECT count(*) FROM employee WHERE ($1='all' OR org=$1) AND NOT (active AND (fired IS NULL OR fired>now()))),
            'activePowers', (SELECT count(*) FROM power WHERE ($1='all' OR org=$1) AND status='active' AND until_date>=current_date),
            'waitingFns', (SELECT count(*) FROM power WHERE ($1='all' OR org=$1) AND status IN ('registering','revoking')),
            'fnsIncidentsOpen', (SELECT count(*) FROM fns_incident i JOIN operation o ON o.id=i.operation_id WHERE ($1='all' OR o.org=$1) AND i.resolved IS NULL),
            'expiringPowers30', (SELECT count(*) FROM power WHERE ($1='all' OR org=$1) AND status='active' AND until_date BETWEEN current_date AND current_date+30),
            'expiringPowers7', (SELECT count(*) FROM power WHERE ($1='all' OR org=$1) AND status='active' AND until_date BETWEEN current_date AND current_date+7),
            'expiringCerts30', (SELECT count(*) FROM employee WHERE ($1='all' OR org=$1) AND active AND status='active' AND cert BETWEEN current_date AND current_date+30),
            'openTasks', (SELECT count(*) FROM task WHERE ($1='all' OR org=$1) AND closed IS NULL),
            'pendingNotices', (SELECT count(*) FROM operation WHERE ($1='all' OR org=$1) AND kind='mail' AND handed_at IS NULL AND (done IS NULL OR result IN ('Нужно вручить лично','Отправлено учебное SMS'))),
            'criticalCounterpartiesPending', (SELECT count(*) FROM counterparty_notice n JOIN counterparty cp ON cp.id=n.counterparty_id AND cp.org=n.org WHERE ($1='all' OR n.org=$1) AND n.status='pending' AND cp.criticality='high'),
            'openRpaTasks', (SELECT count(*) FROM task WHERE ($1='all' OR org=$1) AND kind='revoke_automation' AND closed IS NULL),
            'unconfirmedVpn', (SELECT count(*) FROM device d JOIN employee e USING(login) WHERE ($1='all' OR e.org=$1) AND NOT d.reserve AND (d.checked IS NULL OR d.checked<now()-interval '10 seconds' OR (d.revoked IS NOT NULL AND d.confirmed))),
            'journalTamper24h', (SELECT count(*) FROM security_log.audit WHERE ($1='all' OR org=$1) AND created>now()-interval '24 hours' AND action LIKE 'Попытка %журнал%'),
            'accessDenied24h', (SELECT count(*) FROM security_log.audit WHERE ($1='all' OR org=$1) AND created>now()-interval '24 hours' AND action='Отказ в доступе')
        )",
    )
    .bind(&org)
    .fetch_one(&mut *tx)
    .await?;
    let pending_ops = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'orgId', p.org, 'orgCode', o_org.code, 'orgTitle', o_org.title,
            'powerId', p.id, 'holder', e.name, 'number', e.number, 'status', p.status,
            'syncStatus', o.sync_status, 'attempts', o.tries,
            'waitingSeconds', greatest(0, extract(epoch from now()-o.created))::bigint
         )
         FROM power p
         JOIN org o_org ON o_org.id=p.org
         JOIN employee e ON e.org=p.org AND e.id=p.person
         LEFT JOIN LATERAL (
            SELECT sync_status, tries, created FROM operation WHERE org=p.org AND object=p.id AND kind IN ('sign','revoke')
            ORDER BY created DESC LIMIT 1
         ) o ON true
         WHERE ($1='all' OR p.org=$1) AND p.status IN ('registering','revoking')
         ORDER BY o.created ASC NULLS LAST LIMIT 50",
    )
    .bind(&org)
    .fetch_all(&mut *tx)
    .await?;
    let generated_at = Utc::now().to_rfc3339();
    let payload = json!({
        "org": org_title,
        "code": org_code,
        "hq": org_hq,
        "fnsMode": fns_mode_rep,
        "dataset": dataset_rep,
        "generatedAt": generated_at,
        "generatedBy": u.login,
        "summary": summary,
        "pendingOperations": pending_ops,
        "note": "Отчёт не содержит ИНН, СНИЛС, паролей, ключей VPN и токенов сеансов. Внешние статусы ФНС и ЭДО учебные."
    });
    let hash = digest(&payload.to_string());
    let audit_org = if u.all_orgs { &u.home_org } else { &org };
    audit(
        &mut tx,
        audit_org,
        &u.login,
        if u.all_orgs {
            "Формирование отчёта ИБ (все компании)"
        } else {
            "Формирование отчёта ИБ"
        },
        &hash[..16],
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "report": payload, "sha256": hash })))
}

fn parse_date_param(params: &HashMap<String, String>, key: &str) -> Result<Option<NaiveDate>> {
    let Some(raw) = params.get(key).map(|s| s.trim()).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let d = raw.parse::<NaiveDate>().map_err(|_| invalid())?;
    crate::commands::valid_year(chrono::Datelike::year(&d))?;
    Ok(Some(d))
}

// Reading a page is explicit. Polling the dashboard neither fetches the log
// nor records a view event. The read event itself appears on the next visit.
pub async fn events(
    State(pool): State<PgPool>,
    h: HeaderMap,
    Path(org): Path<String>,
    Query(params): Query<HashMap<String, String>>,
) -> Result<Response> {
    let mut tx = pool.begin().await?;
    let db = &mut *tx;
    let u = user(db, &h, &org, false).await?;
    if !matches!(u.role.as_str(), "security" | "audit") {
        let audit_org = if u.all_orgs { &u.home_org } else { &u.org };
        audit(db, audit_org, &u.login, "Отказ в доступе", "Журнал событий").await?;
        tx.commit().await?;
        return Err(denied());
    }
    tenant_or_all(db, &u).await?;
    let before = cursor(&params)?;
    let q_like = params
        .get("q")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));
    let actor_like = params
        .get("actor")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));
    let action_like = params
        .get("action")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));
    let category = match params
        .get("category")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        Some(c @ ("security" | "mandates" | "dismissal" | "seals" | "vpn")) => Some(c),
        _ => None,
    };
    let from_dt = parse_date_param(&params, "from")?
        .and_then(|d| d.and_hms_opt(0, 0, 0).map(|t| t.and_utc()));
    let to_dt = parse_date_param(&params, "to")?
        .and_then(|d| d.succ_opt())
        .and_then(|d| d.and_hms_opt(0, 0, 0).map(|t| t.and_utc()));
    let rows = scalar::<_, V>(
        "SELECT to_jsonb(a) || jsonb_build_object('orgId', a.org, 'orgCode', o.code, 'orgTitle', o.title)
         FROM security_log.audit a
         LEFT JOIN org o ON o.id=a.org
         WHERE ($1='all' OR a.org=$1)
           AND ($2::bigint IS NULL OR a.id<$2)
           AND ($3::text IS NULL OR a.action ILIKE $3 OR a.actor ILIKE $3 OR a.object ILIKE $3 OR a.id::text ILIKE $3 OR coalesce(o.code,'') ILIKE $3 OR coalesce(o.title,'') ILIKE $3)
           AND ($4::text IS NULL OR a.actor ILIKE $4)
           AND ($5::text IS NULL OR a.action ILIKE $5)
           AND ($6::text IS NULL
                OR ($6='security' AND (a.action ILIKE '%отказ%' OR a.action ILIKE '%попытка%' OR a.action ILIKE '%утрат%'))
                OR ($6='mandates' AND (a.action ILIKE '%мчд%' OR a.action ILIKE '%доверен%'))
                OR ($6='dismissal' AND (a.action ILIKE '%увольн%' OR a.action ILIKE '%приказ%' OR a.action ILIKE '%исправлен%'))
                OR ($6='seals' AND (a.action ILIKE '%печат%' OR a.action IN ('Выдача','Возврат','Утрата')))
                OR ($6='vpn' AND (a.action ILIKE '%vpn%' OR a.action ILIKE '%сеанс%' OR a.action ILIKE '%ключ%')))
           AND ($7::timestamptz IS NULL OR a.created >= $7)
           AND ($8::timestamptz IS NULL OR a.created < $8)
         ORDER BY a.id DESC LIMIT 100",
    )
    .bind(&u.org)
    .bind(before)
    .bind(q_like)
    .bind(actor_like)
    .bind(action_like)
    .bind(category)
    .bind(from_dt)
    .bind(to_dt)
    .fetch_all(&mut *db)
    .await?;
    let audit_org = if u.all_orgs { &u.home_org } else { &u.org };
    audit(
        db,
        audit_org,
        &u.login,
        "Просмотр журнала",
        if u.all_orgs {
            "Журнал событий (все компании)"
        } else {
            "Журнал событий"
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(rows).into_response())
}

pub async fn handle(
    State(pool): State<PgPool>,
    h: HeaderMap,
    Path((org, path)): Path<(String, String)>,
    Query(params): Query<HashMap<String, String>>,
) -> Result<Response> {
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, false).await?;
    tenant_or_all(&mut tx, &u).await?;
    let result = read_scoped(&mut tx, u, org, path, &params).await;
    // Keep an explicit access-denied audit record even for rejected reads.
    tx.commit().await?;
    result
}
async fn archive_view(
    db: &mut PgConnection,
    u: &User,
    params: &HashMap<String, String>,
) -> Result<V> {
    if !matches!(u.role.as_str(), "legal" | "security" | "audit" | "hr") {
        audit(db, &u.org, &u.login, "Отказ в доступе", "Архив").await?;
        return Err(denied());
    }
    let category = params
        .get("category")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty());
    let q_like = params
        .get("q")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));
    let include_powers = matches!(category, None | Some("powers"));
    let include_requests = matches!(category, None | Some("requests"));
    let include_dismissals = matches!(category, None | Some("dismissals"));
    let include_docs = matches!(category, None | Some("orders") | Some("other"));
    let include_acts = matches!(category, None | Some("other"));

    let powers = if include_powers {
        scalar::<_, V>(
            "SELECT to_jsonb(p)-'xml'-'signature' || jsonb_build_object(
                'orgId',p.org,'orgCode',o.code,'orgTitle',o.title,
                'holderName',(SELECT e.name FROM employee e WHERE e.org=p.org AND e.id=p.person),
                'holderDept',(SELECT e.dept FROM employee e WHERE e.org=p.org AND e.id=p.person),
                'renewalConfirmedAt',p.renewal_confirmed_at,
                'renewalConfirmedBy',p.renewal_confirmed_by
             )
             FROM power p JOIN org o ON o.id=p.org
             WHERE ($1='all' OR p.org=$1)
               AND (p.status IN ('revoked','cancelled') OR p.until_date < current_date)
               AND ($2::text IS NULL OR p.id ILIKE $2 OR p.scope ILIKE $2
                    OR EXISTS(SELECT FROM employee e WHERE e.org=p.org AND e.id=p.person AND e.name ILIKE $2))
             ORDER BY p.created DESC, p.id LIMIT 200",
        )
        .bind(&u.org)
        .bind(&q_like)
        .fetch_all(&mut *db)
        .await?
    } else {
        vec![]
    };

    let requests = if include_requests {
        let mut reqs = scalar::<_, V>(
            "SELECT to_jsonb(m)-'operator' || jsonb_build_object(
                'orgId',m.org,'orgCode',o.code,'orgTitle',o.title,
                'kind','mandate_request',
                'holderName',(SELECT e.name FROM employee e WHERE e.org=m.org AND e.id=m.person)
             )
             FROM mandate_request m JOIN org o ON o.id=m.org
             WHERE ($1='all' OR m.org=$1) AND m.stage='cancelled'
               AND ($2::text IS NULL OR m.scope ILIKE $2 OR m.reason ILIKE $2
                    OR EXISTS(SELECT FROM employee e WHERE e.org=m.org AND e.id=m.person AND e.name ILIKE $2))
             ORDER BY m.created DESC LIMIT 200",
        )
        .bind(&u.org)
        .bind(&q_like)
        .fetch_all(&mut *db)
        .await?;
        let pd_done = scalar::<_, V>(
            "SELECT jsonb_build_object(
                'orgId',p.org,'orgCode',o.code,'orgTitle',o.title,
                'kind','pd_change',
                'id',p.id,'person',p.person,
                'holderName',(SELECT e.name FROM employee e WHERE e.org=p.org AND e.id=p.person),
                'fieldName',p.field_name,'newValue',p.new_value,'reason',p.reason,
                'status',p.status,'hrComment',p.hr_comment,
                'adv2Required',p.adv2_required,'adv2Status',p.adv2_status,'adv2Note',p.adv2_note,
                'reviewedBy',p.reviewed_by,'reviewedAt',p.reviewed_at,'createdAt',p.created_at
             )
             FROM pd_change_request p JOIN org o ON o.id=p.org
             WHERE ($1='all' OR p.org=$1) AND p.status IN ('approved','rejected')
               AND ($2::text IS NULL OR p.field_name ILIKE $2 OR p.reason ILIKE $2
                    OR EXISTS(SELECT FROM employee e WHERE e.org=p.org AND e.id=p.person AND e.name ILIKE $2))
             ORDER BY p.created_at DESC LIMIT 200",
        )
        .bind(&u.org)
        .bind(&q_like)
        .fetch_all(&mut *db)
        .await?;
        reqs.extend(pd_done);
        reqs
    } else {
        vec![]
    };

    let dismissals = if include_dismissals {
        let sql = format!(
            "SELECT to_jsonb(c) || jsonb_build_object(
                'orgId',c.org,'orgCode',o.code,'orgTitle',o.title,
                'order',c.order_no,
                'holderName',(SELECT e.name FROM employee e WHERE e.org=c.org AND e.id=c.person),
                'formType',c.form_type,'ackStatus',c.ack_status,'ackNote',c.ack_note,'ackAt',c.ack_at,
                'orderScanRef',c.order_scan_ref,'originalLocation',c.original_location,
                'paperPowersReturned',c.paper_powers_returned
             )
             FROM dismissal c JOIN org o ON o.id=c.org
             WHERE ($1='all' OR c.org=$1)
               AND (c.cancelled IS NOT NULL OR c.corrected IS NOT NULL OR ({COMPLETED_DISMISSAL_SQL}))
               AND ($2::text IS NULL OR c.order_no ILIKE $2 OR c.reason ILIKE $2
                    OR EXISTS(SELECT FROM employee e WHERE e.org=c.org AND e.id=c.person AND e.name ILIKE $2))
             ORDER BY c.created DESC LIMIT 200"
        );
        scalar::<_, V>(&sql)
            .bind(&u.org)
            .bind(&q_like)
            .fetch_all(&mut *db)
            .await?
    } else {
        vec![]
    };

    let documents = if include_docs {
        let only_orders = category == Some("orders");
        let only_other = category == Some("other");
        scalar::<_, V>(
            "SELECT jsonb_build_object(
                'id',d.id,'orgId',d.org,'orgCode',o.code,'orgTitle',o.title,
                'person',d.person,
                'personName',(SELECT e.name FROM employee e WHERE e.org=d.org AND e.id=d.person),
                'category',d.category,'title',d.title,'docNumber',d.doc_number,'fileName',d.file_name,
                'storageLocation',d.storage_location,'status',d.status,
                'employeeSignedAt',d.employee_signed_at,'employerSignedAt',d.employer_signed_at,
                'employerSigner',d.employer_signer,'verifiedBy',d.verified_by,'verifiedAt',d.verified_at,
                'note',d.note,'createdBy',d.created_by,'createdAt',d.created_at
             )
             FROM hr_document d JOIN org o ON o.id=d.org
             WHERE ($1='all' OR d.org=$1)
               AND (NOT $3 OR d.category IN ('dismissal_order','unit_disband_order','order'))
               AND (NOT $4 OR d.category NOT IN ('dismissal_order','unit_disband_order','order'))
               AND ($2::text IS NULL OR d.title ILIKE $2 OR coalesce(d.doc_number,'') ILIKE $2
                    OR coalesce(d.file_name,'') ILIKE $2)
             ORDER BY d.created_at DESC LIMIT 200",
        )
        .bind(&u.org)
        .bind(&q_like)
        .bind(only_orders)
        .bind(only_other)
        .fetch_all(&mut *db)
        .await?
    } else {
        vec![]
    };

    let acts = if include_acts {
        scalar::<_, V>(
            "SELECT to_jsonb(a) || jsonb_build_object(
                'orgId',a.org,'orgCode',o.code,'orgTitle',o.title,
                'holderName',(SELECT e.name FROM employee e WHERE e.org=a.org AND e.id=a.person)
             )
             FROM act a JOIN org o ON o.id=a.org
             WHERE ($1='all' OR a.org=$1)
               AND ($2::text IS NULL OR a.seal ILIKE $2 OR a.kind ILIKE $2 OR a.actor ILIKE $2)
             ORDER BY a.created DESC LIMIT 200",
        )
        .bind(&u.org)
        .bind(&q_like)
        .fetch_all(&mut *db)
        .await?
    } else {
        vec![]
    };

    Ok(json!({
        "powers": powers,
        "requests": requests,
        "dismissals": dismissals,
        "documents": documents,
        "acts": acts
    }))
}

async fn read_scoped(
    db: &mut PgConnection,
    u: User,
    org: String,
    path: String,
    params: &HashMap<String, String>,
) -> Result<Response> {
    let parts = path.split('/').collect::<Vec<_>>();
    // Cross-entity legal link grants ONLY dashboard (scoped) and mandates endpoints.
    if u.via_legal_link {
        let allowed = matches!(
            parts.as_slice(),
            ["dashboard"] | ["mandates"] | ["mandates", _]
        );
        if !allowed {
            audit(
                db,
                &org,
                &u.login,
                "Отказ в доступе",
                "Чужой раздел клиента",
            )
            .await?;
            return Err(denied());
        }
    }
    match parts.as_slice() {
        ["workspace", rest @ ..] => workspace::read(db, &u, rest).await,
        ["people"] => Ok(Json(people_search(db, &u, params).await?).into_response()),
        ["employees"] => {
            if params.get("paged").map(String::as_str) == Some("1")
                || params.contains_key("page")
                || params.contains_key("dept")
                || params.contains_key("city")
                || params.contains_key("state")
                || params.contains_key("q")
                || params.contains_key("sort")
            {
                return Ok(Json(employees_paged(db, &u, params).await?).into_response());
            }
            let total: i64 = scalar("SELECT count(*) FROM employee WHERE ($1='all' OR org=$1)")
                .bind(&u.org)
                .fetch_one(&mut *db)
                .await?;
            if total > 100 {
                return Ok(Json(employees_paged(db, &u, params).await?).into_response());
            }
            let mut data = view(db, &u).await?;
            Ok(Json(data["employees"].take()).into_response())
        }
        ["employees", id] => {
            if !u.staff() && *id != u.person {
                let audit_org = if u.all_orgs { &u.home_org } else { &org };
                audit(db, audit_org, &u.login, "Отказ в доступе", "Чужая карточка").await?;
                return Err(denied());
            }
            Ok(Json(employee_row_json(db, &u, id).await?).into_response())
        }
        ["powers", id, "xml"] => {
            u.allow(&["hr", "security"])?;
            let (power_org, xml): (String, String) = sqlx::query_as(
                "SELECT org, xml FROM power WHERE ($1='all' OR org=$1) AND id=$2 LIMIT 1",
            )
            .bind(&org)
            .bind(id)
            .fetch_one(&mut *db)
            .await?;
            audit(
                db,
                &power_org,
                &u.login,
                "Техническая проверка доверенности",
                id,
            )
            .await?;
            Ok((
                [
                    ("content-type", "application/xml; charset=utf-8"),
                    ("content-disposition", "attachment; filename=power.xml"),
                    ("cache-control", "no-store"),
                    ("x-content-type-options", "nosniff"),
                    ("content-security-policy", "sandbox; default-src 'none'"),
                ],
                xml,
            )
                .into_response())
        }
        ["operations", id] => {
            require(u.staff(), denied())?;
            let data: V = scalar(
                "select to_jsonb(o) from operation o where ($1='all' OR org=$1) and id=$2 LIMIT 1",
            )
            .bind(org)
            .bind(id)
            .fetch_one(&mut *db)
            .await?;
            Ok(Json(data).into_response())
        }
        ["resources", id] => {
            let document = match *id {
                "journal" => {
                    let allowed = u.role=="warehouse" || scalar::<_,bool>(
                        "SELECT EXISTS(SELECT FROM request
                         WHERE org=$1 AND person=$2 AND resource='journal'
                         AND status='granted' AND until_date>=current_date)"
                    ).bind(&org).bind(&u.person).fetch_one(&mut *db).await?;
                    allowed.then(||json!({"title":"Приёмка № 81","text":"Склад Н-2 · 32 палеты · Проверено кладовщиком"}))
                }
                "contract" | "approval" => scalar::<_,V>(
                    "SELECT jsonb_build_object('title',title,'text',body,'approved',approved_at IS NOT NULL)
                     FROM elma_rights WHERE org=$1 AND person=$2 AND kind=$3"
                ).bind(&org).bind(&u.person).bind(id).fetch_optional(&mut *db).await?,
                _ => return Err(missing())
            };
            audit(
                db,
                &org,
                &u.login,
                if document.is_some() {
                    "Чтение документа"
                } else {
                    "Отказ в доступе"
                },
                id,
            )
            .await?;
            let document = document.ok_or_else(denied)?;
            let online: bool = if *id == "journal" {
                scalar(
                    "SELECT coalesce((SELECT online FROM org WHERE has_warehouse ORDER BY id LIMIT 1),
                                    (SELECT online FROM org WHERE id=$1))",
                )
                .bind(&org)
                .fetch_one(&mut *db)
                .await?
            } else {
                scalar("SELECT online FROM org WHERE id=$1")
                    .bind(&org)
                    .fetch_one(&mut *db)
                    .await?
            };
            require(online, Error(503, "Офис недоступен"))?;
            Ok(Json(document).into_response())
        }
        ["dashboard"] => Ok(Json(view(db, &u).await?).into_response()),
        ["archive"] => Ok(Json(archive_view(db, &u, params).await?).into_response()),
        ["hr-documents"] | ["pd-changes"] | ["authority-catalog"] => {
            let rows = match parts[0] {
                "hr-documents" => fetch_hr_documents(db, &u, None).await?,
                "pd-changes" => fetch_pd_changes(db, &u, None).await?,
                _ => fetch_authority_catalog(db, &u, None).await?,
            };
            Ok(Json(rows).into_response())
        }
        [key] | [key, _]
            if [
                "mandates",
                "cases",
                "tasks",
                "requests",
                "powers",
                "seals",
                "acts",
                "hrDocuments",
                "pdChanges",
                "authorityCatalog",
            ]
            .contains(key) =>
        {
            let target_id = parts.get(1).copied();
            let direct = match *key {
                "seals" => Some(fetch_seals(db, &u, target_id).await?),
                "acts" => Some(fetch_acts(db, &u, target_id).await?),
                "requests" => Some(fetch_requests(db, &u, target_id).await?),
                "tasks" => Some(fetch_tasks(db, &u, target_id).await?),
                "hrDocuments" => Some(fetch_hr_documents(db, &u, target_id).await?),
                "pdChanges" => Some(fetch_pd_changes(db, &u, target_id).await?),
                "authorityCatalog" => Some(fetch_authority_catalog(db, &u, target_id).await?),
                _ => None,
            };
            if let Some(rows) = direct {
                if target_id.is_some() {
                    return Ok(Json(rows.into_iter().next().ok_or_else(missing)?).into_response());
                }
                return Ok(Json(rows).into_response());
            }
            let mut data = view(db, &u).await?;
            let mut list = data[*key].take();
            if let Some(id) = target_id {
                return Ok(Json(
                    list.as_array_mut()
                        .ok_or_else(missing)?
                        .iter_mut()
                        .find(|r| r["id"] == *id)
                        .ok_or_else(missing)?
                        .take(),
                )
                .into_response());
            }
            Ok(Json(list).into_response())
        }
        _ => Err(missing()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn journal_change_records_only_valid_event_ids() {
        assert_eq!(log_object(None), "Журнал событий");
        assert_eq!(log_object(Some(&"0042".to_owned())), "42");
        for bad in ["0", "-1", "1.5", "", "secret", "9223372036854775808"] {
            assert_eq!(log_object(Some(&bad.to_owned())), "Журнал событий");
        }
    }
    #[test]
    fn cursor_accepts_only_positive_event_ids() {
        let mut query = HashMap::new();
        assert!(matches!(cursor(&query), Ok(None)));
        query.insert("before".to_owned(), "12".to_owned());
        assert!(matches!(cursor(&query), Ok(Some(12))));
        for bad in ["0", "-1", "1.5", "", "9223372036854775808"] {
            query.insert("before".to_owned(), bad.to_owned());
            assert!(matches!(cursor(&query), Err(Error(422, _))));
        }
    }
    #[test]
    fn event_date_param_validates_format_and_year_range() {
        let mut query = HashMap::new();
        assert!(matches!(parse_date_param(&query, "from"), Ok(None)));
        query.insert("from".to_owned(), "2026-05-01".to_owned());
        assert!(matches!(parse_date_param(&query, "from"), Ok(Some(_))));
        for bad in ["not-a-date", "1999-12-31", "2101-01-01", "20260-01-01"] {
            query.insert("from".to_owned(), bad.to_owned());
            assert!(
                matches!(parse_date_param(&query, "from"), Err(Error(422, _))),
                "expected 422 for {bad}"
            );
        }
    }
}
