use super::*;
use super::cases::{notify_submitter, remember_return};
use super::office::require_fns;
use super::validate::revision;

pub(super) async fn handle_mandates_and_powers(
    db: &mut PgConnection,
    u: &User,
    path: &[&str],
    v: &V,
    version: &str,
) -> Result<Outcome> {
    let org = &u.org;
    let actor = &u.login;
    match path {
        ["mandates"] | ["mandates", _, "resubmit"] => {
            // Any direct employee of the company may submit an MChD request.
            // A director may also file a request on behalf of another active employee
            // (after legal review it still returns to the director for signing).
            require(!u.via_legal_link, denied())?;
            // Reject any attempt to substitute the principal organization via payload.
            for k in ["org", "principal", "company"] {
                if let Some(val) = v.get(k).and_then(V::as_str) {
                    require(val == org, denied())?;
                }
            }
            let target_person: String = if let Some(id) = path.get(1) {
                let (mp, submitted_by): (String, Option<String>) = sqlx::query_as(
                    "SELECT person, submitted_by FROM mandate_request WHERE org=$1 AND id=$2 AND stage='returned'",
                )
                .bind(org)
                .bind(id)
                .fetch_one(&mut *db)
                .await?;
                require(
                    mp == u.person
                        || submitted_by.as_deref() == Some(actor)
                        || matches!(u.role.as_str(), "director" | "hr"),
                    denied(),
                )?;
                mp
            } else if matches!(u.role.as_str(), "director" | "hr") {
                if let Some(pid) = v
                    .get("person")
                    .and_then(V::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    employee(db, u, pid).await?;
                    pid.to_string()
                } else {
                    u.person.clone()
                }
            } else {
                u.person.clone()
            };
            if u.role == "director" && target_person == u.person && path.len() == 1 {
                return Err(Error(
                    403,
                    "Директор не может оформлять МЧД на себя — выберите сотрудника",
                ));
            }
            let scope = field(v, "scope")?;
            let end = until(v)?;
            let reason = field(v, "reason")?;
            let exclusions = v["exclusions"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.len() <= 300 && !s.chars().any(char::is_control));
            require(!scalar::<_,bool>(
                "SELECT EXISTS(SELECT FROM mandate_request WHERE person=$1 AND stage IN ('manager','legal') AND scope=$2
                   UNION ALL SELECT FROM power WHERE person=$1 AND scope=$2 AND (status IN ('registering','revoking')
                     OR (status NOT IN ('revoked','cancelled') AND until_date>=current_date)))"
            ).bind(&target_person).bind(scope).fetch_one(&mut *db).await?,Error(409,"Заявка или доверенность уже существует"))?;
            let is_resubmit = path.len() > 1;
            let bypass_manager = matches!(
                u.role.as_str(),
                "manager" | "director" | "hr" | "legal" | "security"
            );
            let supervisor = if !is_resubmit && !bypass_manager {
                scalar::<_, String>(
                    "SELECT supervisor FROM employee_supervisor WHERE org=$1 AND person=$2",
                )
                .bind(org)
                .bind(&target_person)
                .fetch_optional(&mut *db)
                .await?
            } else {
                None
            };
            let initial_stage = if supervisor.is_some() {
                "manager"
            } else {
                "legal"
            };
            let id: String = if let Some(id) = path.get(1) {
                scalar(
                    "UPDATE mandate_request SET stage='legal',scope=$1,reason=$2,until_date=$3,exclusions=coalesce($7,exclusions),
                        operator=NULL,counsel=NULL,counsel_org=NULL,counsel_dept=NULL,comment=NULL,revision=revision+1
                        WHERE org=$4 AND id=$5 AND (person=$6 OR submitted_by=$9 OR $8) AND stage='returned' RETURNING id",
                )
                .bind(scope)
                .bind(reason)
                .bind(end)
                .bind(org)
                .bind(id)
                .bind(&u.person)
                .bind(exclusions)
                .bind(matches!(u.role.as_str(), "director" | "hr"))
                .bind(actor)
                .fetch_one(&mut *db)
                .await?
            } else {
                scalar(
                    "INSERT INTO mandate_request(org,person,scope,reason,until_date,exclusions,submitted_by,submitted_role,stage)
                        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
                )
                .bind(org)
                .bind(&target_person)
                .bind(scope)
                .bind(reason)
                .bind(end)
                .bind(exclusions)
                .bind(actor)
                .bind(&u.role)
                .bind(initial_stage)
                .fetch_one(&mut *db)
                .await?
            };
            let holder_name: String = scalar("SELECT name FROM employee WHERE org=$1 AND id=$2")
                .bind(org)
                .bind(&target_person)
                .fetch_one(&mut *db)
                .await?;
            let body = format!("{holder_name} · {scope}");
            if let Some(sup_id) = supervisor.as_deref() {
                emit_notice(
                    db,
                    org,
                    Some(sup_id),
                    None,
                    "Заявка на МЧД ждёт вашего согласования",
                    &body,
                    "mandate",
                    Some("mandates"),
                    Some(&id),
                )
                .await?;
                done("Заявка направлена руководителю отдела", &id)
            } else {
                emit_notice(
                    db,
                    org,
                    None,
                    Some("legal"),
                    "Новая заявка на МЧД",
                    &body,
                    "mandate",
                    Some("mandates"),
                    Some(&id),
                )
                .await?;
                done("Заявка направлена юристу компании", &id)
            }
        }
        [
            "mandates",
            req,
            action @ ("manager-approve" | "manager-reject"),
        ] => {
            u.allow(&["manager"])?;
            let r = q("SELECT person, scope, submitted_by FROM mandate_request
                  WHERE org=$1 AND id=$2 AND stage='manager' AND power IS NULL AND revision=$3
                  FOR UPDATE")
            .bind(org)
            .bind(req)
            .bind(revision(v)?)
            .fetch_optional(&mut *db)
            .await?
            .ok_or(Error(409, "Этап или версия заявки изменились"))?;
            let person: String = r.get("person");
            let scope: String = r.get("scope");
            let submitted_by: Option<String> = r.get("submitted_by");
            require(
                person != u.person,
                Error(403, "Нельзя согласовывать собственную заявку на МЧД"),
            )?;
            let in_scope: bool = scalar(
                "SELECT EXISTS(SELECT FROM employee_supervisor WHERE org=$1 AND person=$2 AND supervisor=$3)
                     OR EXISTS(SELECT FROM employee target JOIN employee mgr ON mgr.org=target.org
                                WHERE target.org=$1 AND target.id=$2 AND mgr.id=$3 AND target.dept=mgr.dept)",
            )
            .bind(org)
            .bind(&person)
            .bind(&u.person)
            .fetch_one(&mut *db)
            .await?;
            require(
                in_scope,
                Error(403, "Сотрудник не относится к вашему отделу"),
            )?;
            employee(db, u, &person).await?;
            if *action == "manager-reject" {
                let comment = field(v, "comment")?;
                q("UPDATE mandate_request
                      SET stage='cancelled', dept_manager=$2, manager_decided_at=now(),
                          manager_comment=$3, comment=$3, revision=revision+1
                    WHERE org=$4 AND id=$1")
                .bind(req)
                .bind(actor)
                .bind(comment)
                .bind(org)
                .execute(&mut *db)
                .await?;
                emit_notice(
                    &mut *db,
                    org,
                    Some(&person),
                    None,
                    "Руководитель отклонил заявку на МЧД",
                    comment,
                    "mandate",
                    Some("mandates"),
                    Some(req),
                )
                .await?;
                notify_submitter(
                    db,
                    org,
                    &person,
                    submitted_by.as_deref(),
                    "Руководитель отклонил заявку на МЧД",
                    comment,
                    req,
                )
                .await?;
                return done("Заявка отклонена руководителем", req);
            }
            let manager_note = opt_field(v, "managerNote")?.or(opt_field(v, "note")?);
            q("UPDATE mandate_request
                  SET stage='legal', dept_manager=$2, manager_decided_at=now(),
                      manager_note=$3, revision=revision+1
                WHERE org=$4 AND id=$1")
            .bind(req)
            .bind(actor)
            .bind(manager_note)
            .bind(org)
            .execute(&mut *db)
            .await?;
            let holder_name: String = scalar("SELECT name FROM employee WHERE org=$1 AND id=$2")
                .bind(org)
                .bind(&person)
                .fetch_one(&mut *db)
                .await?;
            let body = format!("{holder_name} · {scope} (согласовано руководителем)");
            emit_notice(
                db,
                org,
                None,
                Some("legal"),
                "Новая заявка на МЧД",
                &body,
                "mandate",
                Some("mandates"),
                Some(req),
            )
            .await?;
            done("Заявка согласована и направлена юристу", req)
        }
        ["mandates", _, "forward" | "generate"] => Err(denied()),
        ["mandates", req, "withdraw"] => {
            require(!u.via_legal_link, denied())?;
            let (person, submitted_by, stage, scope): (String, Option<String>, String, String) =
                sqlx::query_as(
                    "SELECT person, submitted_by, stage, scope FROM mandate_request
                      WHERE org=$1 AND id=$2 AND stage IN ('manager', 'legal', 'returned') AND power IS NULL
                      FOR UPDATE",
                )
                .bind(org)
                .bind(req)
                .fetch_optional(&mut *db)
                .await?
                .ok_or(Error(409, "Заявку нельзя отозвать на этом этапе"))?;
            require(
                person == u.person || submitted_by.as_deref() == Some(actor),
                denied(),
            )?;
            let comment = match v["comment"].as_str().map(str::trim) {
                Some(s) if !s.is_empty() => {
                    require(
                        s.chars().count() <= 300 && !s.chars().any(char::is_control),
                        invalid(),
                    )?;
                    s
                }
                _ => "Отозвана заявителем",
            };
            q(
                "UPDATE mandate_request SET stage='cancelled',comment=$3,revision=revision+1
               WHERE org=$1 AND id=$2",
            )
            .bind(org)
            .bind(req)
            .bind(comment)
            .execute(&mut *db)
            .await?;
            if stage == "legal" {
                let holder_name: String =
                    scalar("SELECT name FROM employee WHERE org=$1 AND id=$2")
                        .bind(org)
                        .bind(&person)
                        .fetch_one(&mut *db)
                        .await?;
                let body = format!("{holder_name} · {scope}: {comment}");
                emit_notice(
                    db,
                    org,
                    None,
                    Some("legal"),
                    "Заявка на МЧД отозвана",
                    &body,
                    "mandate",
                    Some("mandates"),
                    Some(req),
                )
                .await?;
            } else if stage == "manager"
                && let Some(sup_id) = scalar::<_, String>(
                    "SELECT supervisor FROM employee_supervisor WHERE org=$1 AND person=$2",
                )
                .bind(org)
                .bind(&person)
                .fetch_optional(&mut *db)
                .await?
            {
                let holder_name: String =
                    scalar("SELECT name FROM employee WHERE org=$1 AND id=$2")
                        .bind(org)
                        .bind(&person)
                        .fetch_one(&mut *db)
                        .await?;
                let body = format!("{holder_name} · {scope}: {comment}");
                emit_notice(
                    db,
                    org,
                    Some(&sup_id),
                    None,
                    "Заявка на МЧД отозвана",
                    &body,
                    "mandate",
                    Some("mandates"),
                    Some(req),
                )
                .await?;
            }
            done("Заявка на МЧД отозвана", req)
        }
        ["mandates", req, action @ ("approve" | "return" | "reject")] => {
            u.allow(&["legal"])?;
            // Reject any attempt to substitute the principal organization via payload.
            for k in ["org", "principal", "company"] {
                if let Some(val) = v.get(k).and_then(V::as_str) {
                    require(val == org, denied())?;
                }
            }
            let r = q(
                "SELECT person,until_date,exclusions,submitted_by FROM mandate_request WHERE org=$1 AND id=$2
                     AND stage='legal' AND power IS NULL AND revision=$3 FOR UPDATE",
            )
            .bind(org)
            .bind(req)
            .bind(revision(v)?)
            .fetch_optional(&mut *db)
            .await?
            .ok_or(Error(409, "Этап или версия заявки изменились"))?;
            let person: &str = r.get("person");
            let submitted_by: Option<String> = r.get("submitted_by");
            require(
                person != u.person,
                Error(
                    403,
                    "Нельзя согласовывать собственную заявку на МЧД — передайте другому юристу",
                ),
            )?;
            employee(db, u, person).await?;
            if *action == "return" {
                let comment = field(v, "comment")?;
                remember_return(db, u, req, comment).await?;
                q("UPDATE mandate_request SET stage='returned',counsel=$2,counsel_org=$3,counsel_dept=$4,comment=$5,revision=revision+1
                   WHERE id=$1")
                    .bind(req)
                    .bind(actor)
                    .bind(&u.home_org)
                    .bind(&u.legal_dept)
                    .bind(comment)
                    .execute(&mut *db)
                    .await?;
                emit_notice(
                    &mut *db,
                    org,
                    Some(person),
                    None,
                    "Заявка на МЧД возвращена",
                    comment,
                    "mandate",
                    Some("mandates"),
                    Some(req),
                )
                .await?;
                notify_submitter(
                    db,
                    org,
                    person,
                    submitted_by.as_deref(),
                    "Заявка на МЧД возвращена",
                    comment,
                    req,
                )
                .await?;
                return done("Заявка возвращена сотруднику", req);
            }
            if *action == "reject" {
                let comment = field(v, "comment")?;
                remember_return(db, u, req, comment).await?;
                q("UPDATE mandate_request SET stage='cancelled',counsel=$2,counsel_org=$3,counsel_dept=$4,comment=$5,revision=revision+1
                   WHERE id=$1")
                    .bind(req)
                    .bind(actor)
                    .bind(&u.home_org)
                    .bind(&u.legal_dept)
                    .bind(comment)
                    .execute(&mut *db)
                    .await?;
                emit_notice(
                    &mut *db,
                    org,
                    Some(person),
                    None,
                    "Юрист отказал в выдаче МЧД",
                    comment,
                    "mandate",
                    Some("mandates"),
                    Some(req),
                )
                .await?;
                notify_submitter(
                    db,
                    org,
                    person,
                    submitted_by.as_deref(),
                    "Юрист отказал в выдаче МЧД",
                    comment,
                    req,
                )
                .await?;
                return done("Отказано в выдаче МЧД", req);
            }
            let end: NaiveDate = r.get("until_date");
            require(
                end >= Utc::now().date_naive(),
                Error(409, "Срок истёк. Верните заявку для уточнения даты"),
            )?;
            let scope = field(v, "scope")?;
            let holder_row = q("SELECT name,number FROM employee WHERE org=$1 AND id=$2")
                .bind(org)
                .bind(person)
                .fetch_one(&mut *db)
                .await?;
            let name: String = holder_row.get("name");
            let number: String = holder_row.get("number");
            let exclusions: Option<String> = r.get("exclusions");
            let org_title: String = scalar("SELECT title FROM org WHERE id=$1")
                .bind(org)
                .fetch_one(&mut *db)
                .await?;
            require(
                !scalar::<_, bool>(
                    "SELECT EXISTS(SELECT FROM power WHERE person=$1 AND scope=$2
                    AND (status IN ('registering','revoking')
                    OR (status NOT IN ('revoked','cancelled') AND until_date>=current_date)))",
                )
                .bind(person)
                .bind(scope)
                .fetch_one(&mut *db)
                .await?,
                Error(409, "Уже есть доверенность с этими полномочиями"),
            )?;
            let id = format!("МЧД-{}", uid()[..8].to_uppercase());
            let excl_xml = exclusions
                .as_deref()
                .map(|e| format!("<Exclusions>{}</Exclusions>", quick_xml::escape::escape(e)))
                .unwrap_or_default();
            let xml = format!(
                "<Power id=\"{id}\" company=\"{org}\" principal=\"{}\" holder=\"{}\" number=\"{}\" until=\"{end}\" demo=\"true\"><Scope>{}</Scope>{excl_xml}</Power>",
                quick_xml::escape::escape(&org_title),
                quick_xml::escape::escape(&name),
                quick_xml::escape::escape(&number),
                quick_xml::escape::escape(scope)
            );
            q("INSERT INTO power(id,org,person,scope,until_date,xml) VALUES($1,$2,$3,$4,$5,$6)")
                .bind(&id)
                .bind(org)
                .bind(person)
                .bind(scope)
                .bind(end)
                .bind(xml)
                .execute(&mut *db)
                .await?;
            q("UPDATE mandate_request SET stage='xml',power=$1,scope=$3,counsel=$4,counsel_org=$5,counsel_dept=$6,revision=revision+1
               WHERE id=$2")
                .bind(&id)
                .bind(req)
                .bind(scope)
                .bind(actor)
                .bind(&u.home_org)
                .bind(&u.legal_dept)
                .execute(&mut *db)
                .await?;
            let dir_body = format!("{name} · {scope}");
            emit_notice(
                &mut *db,
                org,
                None,
                Some("director"),
                "МЧД готова к подписи",
                &dir_body,
                "mandate",
                Some("powers"),
                Some(&id),
            )
            .await?;
            let holder_body = format!("{scope} · {id}");
            emit_notice(
                db,
                org,
                Some(person),
                None,
                "Юрист согласовал заявку",
                &holder_body,
                "mandate",
                Some("mandates"),
                Some(req),
            )
            .await?;
            done("Передано директору на подпись", &id)
        }
        ["powers", id, action @ ("sign" | "reject" | "revoke")] => {
            u.allow(&["director"])?;
            for k in ["org", "principal", "company"] {
                if let Some(val) = v.get(k).and_then(V::as_str) {
                    require(val == org, denied())?;
                }
            }
            let row = q(
                "select person,scope,status,version,until_date,xml,revoke_requested_at from power where org=$1 and id=$2 for update",
            )
                .bind(org)
                .bind(id)
                .fetch_one(&mut *db)
                .await?;
            let holder: &str = row.get("person");
            let revoke_requested_at: Option<chrono::DateTime<Utc>> =
                row.get("revoke_requested_at");
            if *action == "sign" {
                require_fns(db, u, holder, row.get("scope")).await?;
                require(scalar::<_,bool>("SELECT EXISTS(SELECT FROM employed WHERE id=$1 AND org=$2 AND role='director' AND cert>=current_date)")
                    .bind(&u.person).bind(org).fetch_one(&mut *db).await?,Error(403,"Нужен действующий сертификат директора"))?;
                require(scalar::<_,bool>("select exists(select from mandate_request m join power p on m.power=p.id where m.stage='xml' and m.counsel is not null and m.org=p.org and m.person=p.person and m.scope=p.scope and m.until_date=p.until_date and p.id=$1 and m.counsel<>$2)").bind(id).bind(actor).fetch_one(&mut *db).await?,denied())?;
            }
            let revoke = *action == "revoke";
            require(holder != u.person, denied())?;
            require(
                row.get::<&str, _>("status") == if revoke { "active" } else { "draft" },
                Error(409, "Доверенность уже обработана"),
            )?;
            require(
                version.is_empty()
                    || version.trim_matches('"') == row.get::<i32, _>("version").to_string(),
                Error(412, "Версия доверенности изменилась"),
            )?;
            if !revoke {
                employee(db, u, holder).await?;
            }
            if *action == "reject" {
                let comment = field(v, "comment")?;
                let req:String=scalar("SELECT id FROM mandate_request WHERE org=$1 AND power=$2 AND stage='xml' FOR UPDATE")
                    .bind(org).bind(id).fetch_optional(&mut *db).await?.ok_or(Error(409,"Заявка не найдена или уже обработана"))?;
                remember_return(db, u, &req, comment).await?;
                q("UPDATE power SET status='cancelled',receipt=$2,version=version+1 WHERE id=$1")
                    .bind(id)
                    .bind(comment)
                    .execute(&mut *db)
                    .await?;
                q(
                    "UPDATE mandate_request SET power=NULL,stage='returned',comment=$2,
                   revision=revision+1 WHERE id=$1",
                )
                .bind(req)
                .bind(comment)
                .execute(&mut *db)
                .await?;
                emit_notice(
                    db,
                    org,
                    Some(holder),
                    None,
                    "Доверенность возвращена на доработку",
                    comment,
                    "power",
                    Some("powers"),
                    Some(id),
                )
                .await?;
                return done("Заявка возвращена сотруднику", id);
            }
            if !revoke {
                require(
                    row.get::<NaiveDate, _>("until_date") >= Utc::now().date_naive(),
                    invalid(),
                )?;
            }
            let signature = digest(&format!("{actor}:{}:{action}", row.get::<&str, _>("xml")));
            q("update power set status=$1,version=version+1,receipt=null,signature=coalesce(signature,$2),issued_by=coalesce(issued_by,$3) where id=$4").bind(if revoke{"revoking"}else{"registering"}).bind(signature).bind(actor).bind(id).execute(&mut *db).await?;
            let op: String =
                scalar("insert into operation(org,kind,object) values($1,$2,$3) returning id")
                    .bind(org)
                    .bind(action)
                    .bind(id)
                    .fetch_one(&mut *db)
                    .await?;
            let scope_str: &str = row.get("scope");
            let notice_body = format!("{id} · {scope_str}");
            emit_notice(
                &mut *db,
                org,
                Some(holder),
                None,
                if revoke {
                    "Доверенность отозвана"
                } else {
                    "МЧД подписана"
                },
                &notice_body,
                "power",
                Some("powers"),
                Some(id),
            )
            .await?;
            if revoke && revoke_requested_at.is_some() {
                let emp_name: String = scalar("SELECT name FROM employee WHERE org=$1 AND id=$2")
                    .bind(org)
                    .bind(holder)
                    .fetch_one(&mut *db)
                    .await?;
                let hr_body = format!("{emp_name} · {id} · {scope_str}");
                emit_notice(
                    db,
                    org,
                    None,
                    Some("hr"),
                    "Директор подтвердил отзыв полномочий",
                    &hr_body,
                    "power",
                    Some("powers"),
                    Some(id),
                )
                .await?;
            }
            Ok((
                if revoke {
                    "Подпись заблокирована. Отзыв в очереди"
                } else {
                    "Подписано. Регистрация в очереди"
                },
                id.to_string(),
                json!({"operationId":op}),
            ))
        }
        ["powers", id, "request-revoke"] => {
            u.allow(&["hr"])?;
            let comment = field(v, "comment")?;
            let row = q(
                "SELECT person, status, revoke_requested_at FROM power WHERE org=$1 AND id=$2 FOR UPDATE",
            )
            .bind(org)
            .bind(id)
            .fetch_one(&mut *db)
            .await?;
            let person: String = row.get("person");
            let status: &str = row.get("status");
            let revoke_requested_at: Option<chrono::DateTime<Utc>> =
                row.get("revoke_requested_at");
            require(
                status == "active" && revoke_requested_at.is_none(),
                Error(
                    409,
                    "Запрос на отзыв можно подать только для действующей доверенности без активного запроса",
                ),
            )?;
            q("UPDATE power SET revoke_requested_at=now(), revoke_requested_by=$3, revoke_requested_reason=$4, version=version+1 WHERE org=$1 AND id=$2")
                .bind(org)
                .bind(id)
                .bind(actor)
                .bind(comment)
                .execute(&mut *db)
                .await?;
            let emp_name: String = scalar("SELECT name FROM employee WHERE org=$1 AND id=$2")
                .bind(org)
                .bind(&person)
                .fetch_one(&mut *db)
                .await?;
            let body = format!("{emp_name} · {id}: {comment}");
            emit_notice(
                db,
                org,
                None,
                Some("director"),
                "Запрос на отзыв полномочий",
                &body,
                "power",
                Some("sign"),
                Some(id),
            )
            .await?;
            done("Запрос на отзыв полномочий отправлен директору", id)
        }
        ["powers", id, "revoke-reject"] => {
            u.allow(&["director"])?;
            let comment = field(v, "comment")?;
            let person: String = scalar(
                "UPDATE power SET revoke_requested_at=NULL, revoke_requested_by=NULL, revoke_requested_reason=NULL, version=version+1
                  WHERE org=$1 AND id=$2 AND status='active' AND revoke_requested_at IS NOT NULL
                  RETURNING person",
            )
            .bind(org)
            .bind(id)
            .fetch_optional(&mut *db)
            .await?
            .ok_or(Error(409, "Активный запрос на отзыв доверенности не найден"))?;
            let emp_name: String = scalar("SELECT name FROM employee WHERE org=$1 AND id=$2")
                .bind(org)
                .bind(&person)
                .fetch_one(&mut *db)
                .await?;
            let body = format!("{emp_name} · {id}: {comment}");
            emit_notice(
                db,
                org,
                None,
                Some("hr"),
                "Директор отклонил отзыв полномочий",
                &body,
                "power",
                Some("powers"),
                Some(id),
            )
            .await?;
            done("Запрос на отзыв отклонён", id)
        }
        ["powers", id, "confirm-renewal"] => {
            u.allow(&["director"])?;
            let row = q("SELECT p.person, p.scope, p.status, p.until_date, e.role
                   FROM power p JOIN employed e ON e.org=p.org AND e.id=p.person
                  WHERE p.org=$1 AND p.id=$2 FOR UPDATE OF p")
            .bind(org)
            .bind(id)
            .fetch_optional(&mut *db)
            .await?
            .ok_or(Error(
                409,
                "Действующая доверенность сотрудника кадров не найдена",
            ))?;
            let role: String = row.get("role");
            let status: String = row.get("status");
            let until_date: NaiveDate = row.get("until_date");
            let person: String = row.get("person");
            let scope: String = row.get("scope");
            require(
                role == "hr",
                Error(
                    409,
                    "Подтверждение продления доступно только для МЧД сотрудника кадров",
                ),
            )?;
            let today = Utc::now().date_naive();
            require(
                status == "active" && until_date >= today && (until_date - today).num_days() <= 30,
                Error(
                    409,
                    "Продление подтверждается только для действующей МЧД со сроком до 30 дней",
                ),
            )?;
            q("UPDATE power SET renewal_confirmed_at=now(), renewal_confirmed_by=$3, version=version+1
                WHERE org=$1 AND id=$2")
                .bind(org)
                .bind(id)
                .bind(actor)
                .execute(&mut *db)
                .await?;
            let body = format!(
                "{id} · {scope} (до {until_date}). Подайте новую заявку на МЧД после истечения или отзыва текущей."
            );
            emit_notice(
                db,
                org,
                Some(&person),
                None,
                "Директор подтвердил необходимость новой МЧД",
                &body,
                "power",
                Some("mandates"),
                Some(id),
            )
            .await?;
            done("Необходимость оформления новой МЧД подтверждена", id)
        }
        _ => Err(missing()),
    }
}
