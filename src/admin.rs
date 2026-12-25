use super::*;
use crate::commands::{Outcome, done, field};

pub async fn view(db: &mut PgConnection, u: &User) -> Result<V> {
    let units = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id',d.id,'name',d.name,'parent',d.parent,'manager',m.id,
            'employeeCount',coalesce(cnt.n,0),
            'status',d.status,'disbandedAt',d.disbanded_at,
            'disbandOrderNo',d.disband_order_no,'disbandDate',d.disband_date,
            'disbandOrderDoc',d.disband_order_doc,'disbandNote',d.disband_note
         )
         FROM department d
         LEFT JOIN employed m ON m.org=d.org AND m.id=d.manager AND m.role='manager'
         LEFT JOIN (SELECT dept, count(*) AS n FROM employed WHERE org=$1 GROUP BY dept) cnt
           ON cnt.dept=d.name
         WHERE d.org=$1 ORDER BY d.name",
    )
    .bind(&u.org)
    .fetch_all(&mut *db)
    .await?;
    let managers = scalar::<_, V>(
        "SELECT jsonb_build_object('id',id,'name',name) FROM employed
          WHERE org=$1 AND role='manager' ORDER BY name",
    )
    .bind(&u.org)
    .fetch_all(&mut *db)
    .await?;

    let mut admin = json!({"units":units,"managers":managers,"team":[],"accounts":[]});
    match u.role.as_str() {
        "sysadmin" => {
            // Sessions and VPN profiles belong to a person. Local administrators
            // cannot interrupt a colleague's work at another employer.
            let rows = scalar::<_, V>(
                "SELECT jsonb_build_object('id',e.id,'login',e.login,'name',e.name,
                   'active',e.active AND (e.fired IS NULL OR e.fired>now()),
                   'manageable',e.login<>$2 AND NOT EXISTS(
                      SELECT FROM employed other WHERE other.login=e.login AND other.org<>e.org),
                   'sessions',(SELECT count(*) FROM session s JOIN device d USING(profile)
                     WHERE d.login=e.login AND d.revoked IS NULL AND NOT EXISTS(
                       SELECT FROM employed other WHERE other.login=e.login AND other.org<>e.org)
                       AND s.issued>now()-interval '8 hours'
                       AND s.seen>now()-interval '30 minutes'))
                 FROM employee e WHERE e.org=$1 AND e.login IS NOT NULL ORDER BY e.name LIMIT 100",
            )
            .bind(&u.org)
            .bind(&u.login)
            .fetch_all(db)
            .await?;
            admin["accounts"] = json!(rows);
        }
        "dba" => {
            // No SQL input, connection identities, queries, table contents or file
            // paths from the client. Only predefined health indicators.
            admin["database"]=scalar::<_,V>(
                "SELECT jsonb_build_object(
                    'bytes',pg_database_size(current_database()),'connections',s.numbackends,
                    'transactions',s.xact_commit + s.xact_rollback,'rollbacks',s.xact_rollback,
                    'tables',(SELECT count(*) FROM pg_stat_user_tables),
                    'backups',coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id DESC) FROM
                        (SELECT id,created,bytes,verified FROM public.backup_report ORDER BY id DESC LIMIT 10) b
                    ),'[]'::jsonb))
                 FROM pg_stat_database s WHERE s.datname=current_database()"
            ).fetch_one(db).await?;
        }
        "manager" => {
            let team = scalar::<_, V>(
                "SELECT jsonb_build_object('id',e.id,'name',e.name,'job',e.job,
                                          'dept',e.dept,'number',e.number)
                 FROM employee_supervisor s JOIN employee e ON e.id=s.person AND e.org=s.org
                 WHERE s.org=$1 AND s.supervisor=$2 ORDER BY e.name",
            )
            .bind(&u.org)
            .bind(&u.person)
            .fetch_all(db)
            .await?;
            admin["team"] = json!(team);
        }
        _ => {}
    }
    Ok(admin)
}

fn optional_id<'a>(v: &'a V, key: &str) -> Result<Option<&'a str>> {
    if v[key].is_null() || v[key] == "" {
        Ok(None)
    } else {
        field(v, key).map(Some)
    }
}

async fn unit(db: &mut PgConnection, u: &User, id: Option<&str>, v: &V) -> Result<Outcome> {
    u.allow(&["hr"])?;
    let name = field(v, "name")?;
    let parent = optional_id(v, "parent")?;
    let manager = optional_id(v, "manager")?;
    if let Some(person) = manager {
        require(person != u.person, denied())?;
        require(
            scalar::<_, bool>(
                "SELECT EXISTS(SELECT FROM employed WHERE org=$1 AND id=$2 AND role='manager')",
            )
            .bind(&u.org)
            .bind(person)
            .fetch_one(&mut *db)
            .await?,
            Error(422, "Выберите действующего руководителя этой компании"),
        )?;
    }
    if let Some(parent_id) = parent {
        q("SELECT id FROM department WHERE org=$1 AND id=$2")
            .bind(&u.org)
            .bind(parent_id)
            .fetch_one(&mut *db)
            .await?;
        if let Some(root) = id {
            let cycle = scalar::<_, bool>(
                "WITH RECURSIVE tree AS (
                     SELECT id FROM department WHERE org=$1 AND id=$2
                     UNION SELECT d.id FROM department d JOIN tree t ON t.id=d.parent WHERE d.org=$1
                 ) SELECT EXISTS(SELECT FROM tree WHERE id=$3)",
            )
            .bind(&u.org)
            .bind(root)
            .bind(parent_id)
            .fetch_one(&mut *db)
            .await?;
            require(
                !cycle,
                Error(
                    409,
                    "Нельзя подчинить отдел самому себе или его дочернему отделу",
                ),
            )?;
        }
    }
    if let Some(id) = id {
        let previous_name: String =
            scalar("SELECT name FROM department WHERE org=$1 AND id=$2 FOR UPDATE")
                .bind(&u.org)
                .bind(id)
                .fetch_one(&mut *db)
                .await?;
        q("UPDATE department SET name=$1,parent=$2,manager=$3 WHERE org=$4 AND id=$5 RETURNING id")
            .bind(name)
            .bind(parent)
            .bind(manager)
            .bind(&u.org)
            .bind(id)
            .fetch_one(&mut *db)
            .await?;
        if name != previous_name {
            // Keep the existing chat with this department. Reusing the old name
            // for a different unit must not expose the original chat history.
            q("UPDATE work_post SET dept=$1 WHERE org=$2 AND dept=$3")
                .bind(name)
                .bind(&u.org)
                .bind(previous_name)
                .execute(&mut *db)
                .await?;
        }
        // A change of approver invalidates decisions on outstanding requests.
        // Never skip an already required approval when a manager leaves.
        q("UPDATE request r SET status='manager',manager=NULL,director=NULL,security=NULL
           FROM employee_supervisor s WHERE r.org=$1 AND s.org=r.org AND s.person=r.person
             AND r.status IN ('director','security') AND r.manager IS DISTINCT FROM s.supervisor_login")
           .bind(&u.org).execute(db).await?;
        done("Отдел обновлён", id)
    } else {
        let id: String = scalar(
            "INSERT INTO department(org,name,parent,manager) VALUES($1,$2,$3,$4) RETURNING id",
        )
        .bind(&u.org)
        .bind(name)
        .bind(parent)
        .bind(manager)
        .fetch_one(db)
        .await?;
        done("Отдел создан", &id)
    }
}

async fn disband_unit(db: &mut PgConnection, u: &User, id: &str, v: &V) -> Result<Outcome> {
    u.allow(&["hr"])?;
    let order_no = field(v, "orderNo")?;
    let disband_date = field(v, "disbandDate")?
        .parse::<NaiveDate>()
        .map_err(|_| invalid())?;
    crate::commands::valid_year(chrono::Datelike::year(&disband_date))?;
    let order_doc = field(v, "orderDoc")?;
    let note = v["note"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= 500 && !s.chars().any(char::is_control));
    let row = q("SELECT name, status FROM department WHERE org=$1 AND id=$2 FOR UPDATE")
        .bind(&u.org)
        .bind(id)
        .fetch_one(&mut *db)
        .await?;
    let name: String = row.get("name");
    let status: String = row.get("status");
    require(
        status != "disbanded",
        Error(409, "Подразделение уже расформировано"),
    )?;
    q("UPDATE department
          SET status='disbanded', disbanded_at=now(), disband_order_no=$3,
              disband_date=$4, disband_order_doc=$5, disband_note=$6
        WHERE org=$1 AND id=$2")
    .bind(&u.org)
    .bind(id)
    .bind(order_no)
    .bind(disband_date)
    .bind(order_doc)
    .bind(note)
    .execute(&mut *db)
    .await?;
    let doc_title = format!("Приказ о расформировании: {name}");
    q(
        "INSERT INTO hr_document(org,category,title,doc_number,file_name,status,note,created_by)
       VALUES($1,'unit_disband_order',$2,$3,$4,'verified',$5,$6)",
    )
    .bind(&u.org)
    .bind(&doc_title)
    .bind(order_no)
    .bind(order_doc)
    .bind(note)
    .bind(&u.login)
    .execute(&mut *db)
    .await?;
    let body = format!("{name} · Приказ № {order_no} от {disband_date}");
    crate::commands::emit_notice(
        &mut *db,
        &u.org,
        None,
        Some("legal"),
        "Подразделение расформировано",
        &body,
        "unit",
        Some("admin"),
        Some(id),
    )
    .await?;
    crate::commands::emit_notice(
        db,
        &u.org,
        None,
        Some("it"),
        "Подразделение расформировано",
        &body,
        "unit",
        Some("admin"),
        Some(id),
    )
    .await?;
    done("Подразделение расформировано (история сохранена)", id)
}

async fn delete_unit(db: &mut PgConnection, u: &User, id: &str) -> Result<Outcome> {
    u.allow(&["hr"])?;
    let name: String = scalar("SELECT name FROM department WHERE org=$1 AND id=$2 FOR UPDATE")
        .bind(&u.org)
        .bind(id)
        .fetch_one(&mut *db)
        .await?;
    let has_children: bool =
        scalar("SELECT EXISTS(SELECT FROM department WHERE org=$1 AND parent=$2)")
            .bind(&u.org)
            .bind(id)
            .fetch_one(&mut *db)
            .await?;
    require(
        !has_children,
        Error(409, "Сначала удалите или перенесите дочерние подразделения"),
    )?;
    let has_employees: bool =
        scalar("SELECT EXISTS(SELECT FROM employee WHERE org=$1 AND dept=$2)")
            .bind(&u.org)
            .bind(&name)
            .fetch_one(&mut *db)
            .await?;
    require(
        !has_employees,
        Error(
            409,
            "В подразделении есть сотрудники — сначала переведите их",
        ),
    )?;
    q("DELETE FROM department WHERE org=$1 AND id=$2")
        .bind(&u.org)
        .bind(id)
        .execute(db)
        .await?;
    done("Подразделение удалено", id)
}

async fn transfer(db: &mut PgConnection, u: &User, id: &str, v: &V) -> Result<Outcome> {
    u.allow(&["hr"])?;
    require(id != u.person && v.get("role").is_none(), denied())?;
    let job = field(v, "job")?;
    let reason = field(v, "reason")?;
    let unit = field(v, "unit")?;
    let new_dept: String = scalar("SELECT name FROM department WHERE org=$1 AND id=$2")
        .bind(&u.org)
        .bind(unit)
        .fetch_one(&mut *db)
        .await?;
    let e = q(
        "SELECT role,job,dept,fired IS NOT NULL AS leaving FROM employee
        WHERE id=$1 AND org=$2 AND active AND (fired IS NULL OR fired>now()) FOR UPDATE",
    )
    .bind(id)
    .bind(&u.org)
    .fetch_one(&mut *db)
    .await?;
    require(
        e.get::<&str, _>("role") == "employee",
        Error(
            403,
            "Для перевода сотрудника со специальной ролью требуется проверка ИБ",
        ),
    )?;
    require(
        !e.get::<bool, _>("leaving"),
        Error(409, "Сначала разберите приказ об увольнении"),
    )?;
    let old_dept: &str = e.get("dept");
    let old_job: &str = e.get("job");
    require(
        new_dept != old_dept || job != old_job,
        Error(422, "Укажите другой отдел или должность"),
    )?;
    let unresolved=scalar::<_,bool>(
        "SELECT EXISTS(SELECT FROM seal WHERE person=$1)
           OR EXISTS(SELECT FROM power WHERE person=$1
             AND (status IN ('registering','revoking') OR (status='active' AND until_date>=current_date)))"
    ).bind(id).fetch_one(&mut *db).await?;
    require(
        !unresolved,
        Error(
            409,
            "До перевода верните печати и дождитесь отзыва действующих МЧД",
        ),
    )?;
    q("INSERT INTO employee_transfer(org,person,previous_department,next_department,previous_job,next_job,reason,actor)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)")
        .bind(&u.org).bind(id).bind(old_dept).bind(&new_dept).bind(old_job)
        .bind(job).bind(reason).bind(&u.login).execute(&mut *db).await?;
    q(
        "UPDATE request SET status='closed',comment='Перевод сотрудника' WHERE org=$1 AND person=$2
       AND status IN ('manager','director','security','granted')",
    )
    .bind(&u.org)
    .bind(id)
    .execute(&mut *db)
    .await?;
    q("DELETE FROM work_reader WHERE org=$1 AND reader=$2")
        .bind(&u.org)
        .bind(id)
        .execute(&mut *db)
        .await?;
    q("UPDATE elma_document SET reviewer_revoked_at=now() WHERE org=$1 AND reviewer=$2 AND reviewer_revoked_at IS NULL")
        .bind(&u.org).bind(id).execute(&mut *db).await?;
    q(
        "UPDATE mandate_request SET stage='cancelled',comment='Перевод сотрудника'
        WHERE org=$1 AND person=$2 AND stage IN ('manager','legal','returned')",
    )
    .bind(&u.org)
    .bind(id)
    .execute(&mut *db)
    .await?;
    q(
        "UPDATE power SET status='cancelled',receipt='Перевод сотрудника',version=version+1
        WHERE org=$1 AND person=$2 AND status='draft'",
    )
    .bind(&u.org)
    .bind(id)
    .execute(&mut *db)
    .await?;
    q("UPDATE employee SET dept=$1,job=$2,can_sign=false,version=version+1 WHERE org=$3 AND id=$4")
        .bind(new_dept)
        .bind(job)
        .bind(&u.org)
        .bind(id)
        .execute(db)
        .await?;
    done("Сотрудник переведён. Прежние разрешения закрыты", id)
}

pub async fn apply(db: &mut PgConnection, u: &User, path: &[&str], v: &V) -> Result<Outcome> {
    match path {
        ["units"] => unit(db, u, None, v).await,
        ["units", id, "edit"] => unit(db, u, Some(id), v).await,
        ["units", id, "disband"] => disband_unit(db, u, id, v).await,
        ["units", id, "delete"] => delete_unit(db, u, id).await,
        ["employees", id, "transfer"] => transfer(db, u, id, v).await,
        ["accounts", id, "reset-2fa"] => {
            u.allow(&["sysadmin", "it", "security"])?;
            let row = q("SELECT login, name FROM employee WHERE org=$1 AND id=$2")
                .bind(&u.org)
                .bind(id)
                .fetch_one(&mut *db)
                .await?;
            let login: Option<String> = row.get("login");
            let name: String = row.get("name");
            if let Some(ref target_login) = login
                && u.role != "security"
                && !u.all_orgs
            {
                require(
                    !scalar::<_, bool>(
                        "SELECT EXISTS(SELECT FROM employed WHERE login=$1 AND org<>$2)",
                    )
                    .bind(target_login)
                    .bind(&u.org)
                    .fetch_one(&mut *db)
                    .await?,
                    Error(
                        403,
                        "Сброс 2FA сотрудника нескольких компаний доступен только службе ИБ",
                    ),
                )?;
            }
            let target_ref = login.as_deref().unwrap_or(id);
            let body = format!("{name} ({target_ref}) · Запрос на сброс 2FA от {}", u.login);
            crate::commands::emit_notice(
                db,
                &u.org,
                None,
                Some("security"),
                "Запрошен сброс 2FA",
                &body,
                "security",
                Some("devices"),
                Some(id),
            )
            .await?;
            Ok((
                "Запрос на сброс второго фактора (2FA)",
                target_ref.to_string(),
                json!({
                    "target": target_ref,
                    "note": "Запрос зафиксирован в журнале ИБ. Фактическое удаление OTP-ключа выполняется администратором в Keycloak"
                }),
            ))
        }
        ["accounts", id, "logout"] => {
            u.allow(&["sysadmin"])?;
            require(*id != u.person, denied())?;
            let login: Option<String> =
                scalar("SELECT login FROM employee WHERE org=$1 AND id=$2 FOR UPDATE")
                    .bind(&u.org)
                    .bind(id)
                    .fetch_one(&mut *db)
                    .await?;
            let login = login.ok_or(Error(409, "У сотрудника нет учётной записи"))?;
            require(
                !scalar::<_, bool>(
                    "SELECT EXISTS(SELECT FROM employed WHERE login=$1 AND org<>$2)",
                )
                .bind(&login)
                .bind(&u.org)
                .fetch_one(&mut *db)
                .await?,
                Error(
                    403,
                    "Доступ к другим компаниям может закрыть только служба ИБ",
                ),
            )?;
            q("DELETE FROM challenge WHERE profile IN (SELECT profile FROM device WHERE login=$1)")
                .bind(&login)
                .execute(&mut *db)
                .await?;
            q("DELETE FROM session WHERE profile IN (SELECT profile FROM device WHERE login=$1)")
                .bind(&login)
                .execute(db)
                .await?;
            done("Сеансы портала завершены", id)
        }
        _ => Err(missing()),
    }
}
