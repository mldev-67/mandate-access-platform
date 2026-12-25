use super::*;
use sqlx::Connection;

mod cases;
mod hr_docs;
mod office;
mod powers;
mod seals;
mod validate;
#[cfg(test)]
mod tests;

use cases::correct_case;
use office::office;
pub(crate) use validate::{field, opt_field, valid_year};
use validate::{command_name, confirm_number, until, validate_email, validate_phone};

async fn employee(db: &mut PgConnection, u: &User, id: &str) -> Result<()> {
    require(
        scalar::<_, bool>("select true from employee where org=$1 and id=$2 and active and (fired is null or fired>now()) for update")
            .bind(&u.org)
            .bind(id)
            .fetch_optional(db)
            .await?
            .is_some(),
        Error(409, "Сотрудник не работает в этой компании"),
    )
}
#[allow(clippy::too_many_arguments)]
pub(crate) async fn emit_notice(
    db: &mut PgConnection,
    org: &str,
    recipient_person: Option<&str>,
    recipient_role: Option<&str>,
    title: &str,
    body: &str,
    kind: &str,
    link_tab: Option<&str>,
    link_id: Option<&str>,
) -> Result<()> {
    q(
        "INSERT INTO portal_notice(org,recipient_person,recipient_role,title,body,kind,link_tab,link_id)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
    )
    .bind(org)
    .bind(recipient_person)
    .bind(recipient_role)
    .bind(title)
    .bind(body)
    .bind(kind)
    .bind(link_tab)
    .bind(link_id)
    .execute(db)
    .await?;
    Ok(())
}

pub(crate) fn idempotency_key(h: &HeaderMap) -> Result<&str> {
    let key = header(h, "idempotency-key");
    require(!key.is_empty() && key.len() < 120, invalid())?;
    Ok(key)
}

pub(crate) async fn check_idempotency(
    db: &mut PgConnection,
    actor: &str,
    key: &str,
    hash: &str,
) -> Result<Option<V>> {
    if let Some((old, reply)) = sqlx::query_as::<_, (String, V)>(
        "SELECT hash, reply FROM commands WHERE actor=$1 AND key=$2",
    )
    .bind(actor)
    .bind(key)
    .fetch_optional(db)
    .await?
    {
        require(
            old == hash,
            Error(409, "Этот ключ использован для другой команды"),
        )?;
        return Ok(Some(reply));
    }
    Ok(None)
}

pub async fn handle(
    State(pool): State<PgPool>,
    Path((org, path)): Path<(String, String)>,
    h: HeaderMap,
    Json(data): Json<V>,
) -> Result<Response> {
    let key = idempotency_key(&h)?;
    let hash = digest(&format!("{org}/{path}/{data}"));
    let mut tx = pool.begin().await?;
    let db = &mut *tx;
    let u = user(db, &h, &org, true).await?;
    let lock_org = if u.all_orgs {
        require(
            path == "alerts/read",
            Error(409, "Выберите конкретную компанию для выполнения операции"),
        )?;
        u.home_org.clone()
    } else {
        org.clone()
    };
    q("select id from org where id=$1 for update")
        .bind(&lock_org)
        .fetch_one(&mut *db)
        .await?;
    tenant_or_all(db, &u).await?;
    let reply = if let Some(reply) = check_idempotency(&mut *db, &u.login, key, &hash).await? {
        reply
    } else {
        let parts = path.split('/').collect::<Vec<_>>();
        // Step-up re-authentication (HTTP 428) is disabled per product requirement:
        // an active authenticated portal session is sufficient for in-app actions.
        // Roll back even partial changes before persisting a denial. No
        // failed command is cached as an idempotent success.
        let mut changes = db.begin().await?;
        let (action, id, mut reply) =
            match apply(&mut changes, &u, &parts, &data, header(&h, "if-match")).await {
                Ok(result) => {
                    changes.commit().await?;
                    result
                }
                Err(err @ Error(403, _)) => {
                    changes.rollback().await?;
                    audit(
                        db,
                        &lock_org,
                        &u.login,
                        "Отказ в доступе",
                        command_name(&parts),
                    )
                    .await?;
                    tx.commit().await?;
                    return Err(err);
                }
                Err(err) => return Err(err),
            };
        reply["id"] = json!(id);
        reply["message"] = json!(action);
        audit(db, &lock_org, &u.login, action, &id).await?;
        if reply["code"].is_null() {
            q("insert into commands values($1,$2,$3,$4)")
                .bind(&u.login)
                .bind(key)
                .bind(hash)
                .bind(&reply)
                .execute(&mut *db)
                .await?;
        }
        reply
    };
    tx.commit().await?;
    Ok((
        if reply["operationId"].is_string() {
            StatusCode::ACCEPTED
        } else {
            StatusCode::OK
        },
        Json(reply),
    )
        .into_response())
}
pub(crate) type Outcome = (&'static str, String, V);
pub(crate) fn done(message: &'static str, id: &str) -> Result<Outcome> {
    Ok((message, id.to_owned(), json!({})))
}
async fn apply(
    db: &mut PgConnection,
    u: &User,
    path: &[&str],
    v: &V,
    version: &str,
) -> Result<Outcome> {
    let org = &u.org;
    let actor = &u.login;
    // Cross-entity legal link allows ONLY reviewing mandate requests of the linked client.
    if u.via_legal_link && !matches!(path, ["mandates", _, "approve" | "return" | "reject"]) {
        return Err(denied());
    }
    match path {
        ["alerts", "read"] => {
            if u.all_orgs {
                if v["all"].as_bool() == Some(true) {
                    q("INSERT INTO portal_notice_read(login, notice_id)
                         SELECT $1, n.id FROM portal_notice n
                          WHERE n.created_at >= now() - interval '48 hours'
                            AND (n.recipient_person=$2 OR n.recipient_role=$3)
                         ON CONFLICT (login, notice_id) DO NOTHING")
                    .bind(actor)
                    .bind(&u.person)
                    .bind(&u.role)
                    .execute(&mut *db)
                    .await?;
                } else if let Some(arr) = v["ids"].as_array() {
                    let ids: Vec<i64> = arr.iter().filter_map(V::as_i64).collect();
                    if !ids.is_empty() {
                        q("INSERT INTO portal_notice_read(login, notice_id)
                             SELECT $1, n.id FROM portal_notice n
                              WHERE n.id = ANY($4)
                                AND n.created_at >= now() - interval '48 hours'
                                AND (n.recipient_person=$2 OR n.recipient_role=$3)
                             ON CONFLICT (login, notice_id) DO NOTHING")
                        .bind(actor)
                        .bind(&u.person)
                        .bind(&u.role)
                        .bind(ids)
                        .execute(&mut *db)
                        .await?;
                    }
                }
                return Ok(("Чтение уведомлений", "all".into(), json!({ "ok": true })));
            }
            q("DELETE FROM portal_notice WHERE org=$1 AND created_at < now() - interval '48 hours'")
                .bind(org)
                .execute(&mut *db)
                .await?;
            if v["all"].as_bool() == Some(true) {
                q("INSERT INTO portal_notice_read(login, notice_id)
                     SELECT $1, n.id FROM portal_notice n
                      WHERE n.org=$2
                        AND n.created_at >= now() - interval '48 hours'
                        AND (n.recipient_person=$3 OR n.recipient_role=$4)
                     ON CONFLICT (login, notice_id) DO NOTHING")
                .bind(actor)
                .bind(org)
                .bind(&u.person)
                .bind(&u.role)
                .execute(&mut *db)
                .await?;
            } else if let Some(arr) = v["ids"].as_array() {
                let ids: Vec<i64> = arr.iter().filter_map(V::as_i64).collect();
                if !ids.is_empty() {
                    q("INSERT INTO portal_notice_read(login, notice_id)
                         SELECT $1, n.id FROM portal_notice n
                          WHERE n.org=$2
                            AND n.id = ANY($5)
                            AND n.created_at >= now() - interval '48 hours'
                            AND (n.recipient_person=$3 OR n.recipient_role=$4)
                         ON CONFLICT (login, notice_id) DO NOTHING")
                    .bind(actor)
                    .bind(org)
                    .bind(&u.person)
                    .bind(&u.role)
                    .bind(&ids)
                    .execute(&mut *db)
                    .await?;
                }
            }
            done("Уведомления отмечены прочитанными", &u.person)
        }
        ["workspace", rest @ ..] => workspace::apply(db, u, rest, v).await,
        ["notifications", id, "handed"] => crate::notify::handed(db, u, id, v).await,
        ["accounts", _, "logout"]
        | ["accounts", _, "reset-2fa"]
        | ["units", ..]
        | ["employees", _, "transfer"] => admin::apply(db, u, path, v).await,
        ["me", "contact"] => {
            require(!u.via_legal_link, denied())?;
            let email = validate_email(v["email"].as_str().unwrap_or_default())?;
            let phone = validate_phone(v)?;
            q(
                "INSERT INTO notice_contact(person, mailbox, phone, verified_at, disabled_at)
               VALUES($1, $2, $3, now(), NULL)
               ON CONFLICT (person) DO UPDATE
               SET mailbox=EXCLUDED.mailbox,
                   phone=EXCLUDED.phone,
                   verified_at=now(),
                   disabled_at=NULL",
            )
            .bind(&u.person)
            .bind(&email)
            .bind(&phone)
            .execute(db)
            .await?;
            done("Контакты сохранены", &u.person)
        }
        ["employees"] => {
            u.allow(&["hr"])?;
            require(
                v.get("role").is_none() && v.get("login").is_none() && v.get("org").is_none(),
                denied(),
            )?;
            let dataset: String = scalar("SELECT dataset FROM org WHERE id=$1")
                .bind(org)
                .fetch_one(&mut *db)
                .await?;
            let (login, inn, snils, req_status): (
                Option<String>,
                Option<&str>,
                Option<&str>,
                &str,
            ) = if dataset == "meridian" {
                let inn_opt = v["inn"].as_str().map(str::trim).filter(|s| !s.is_empty());
                let snils_opt = v["snils"].as_str().map(str::trim).filter(|s| !s.is_empty());
                if let Some(i) = inn_opt {
                    require(
                        i.len() == 12 && i.bytes().all(|x| x.is_ascii_digit()),
                        invalid(),
                    )?;
                }
                if let Some(s) = snils_opt {
                    require(
                        s.len() == 11 && s.bytes().all(|x| x.is_ascii_digit()),
                        invalid(),
                    )?;
                }
                let st = if inn_opt.is_some() && snils_opt.is_some() {
                    "present"
                } else {
                    "missing_source"
                };
                (None, inn_opt, snils_opt, st)
            } else {
                // A single pool of pre-provisioned identities is shared between companies.
                q("select pg_advisory_xact_lock(1512)")
                    .execute(&mut *db)
                    .await?;
                let l: String = scalar("select login from account a where login like 'staff%' and not exists(select from assigned_login e where e.login=a.login) order by length(login),login limit 1 for update").fetch_optional(&mut *db).await?.ok_or(Error(409,"Все учебные учётные записи заняты"))?;
                let i = field(v, "inn")?;
                let s = field(v, "snils")?;
                require(
                    i.len() == 12
                        && s.len() == 11
                        && i.bytes().chain(s.bytes()).all(|x| x.is_ascii_digit()),
                    invalid(),
                )?;
                (Some(l), Some(i), Some(s), "present")
            };
            let city = v["city"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned);
            q("INSERT INTO department(org,name) VALUES($1,$2) ON CONFLICT(org,name) DO NOTHING")
                .bind(org)
                .bind(field(v, "dept")?)
                .execute(&mut *db)
                .await?;
            let id: String = scalar("insert into employee(org,login,name,number,job,dept,city,inn,snils,requisites_status,active) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true) returning id")
                .bind(org)
                .bind(&login)
                .bind(field(v, "name")?)
                .bind(field(v, "number")?)
                .bind(field(v, "job")?)
                .bind(field(v, "dept")?)
                .bind(&city)
                .bind(inn)
                .bind(snils)
                .bind(req_status)
                .fetch_one(db)
                .await?;
            Ok(("Создана карточка", id, json!({"login":login})))
        }
        ["employees", id, "certificate"] => {
            u.allow(&["hr"])?;
            require(*id != u.person, denied())?;
            employee(db, u, id).await?;
            q("update employee set cert=$1,version=version+1 where id=$2")
                .bind(until(v)?)
                .bind(id)
                .execute(db)
                .await?;
            done("Сертификат учтён", id)
        }
        ["employees", id, "suspend"] => {
            u.allow(&["hr"])?;
            require(*id != u.person, denied())?;
            let reason = field(v, "reason")?;
            let leave_until: Option<NaiveDate> = match v["until"].as_str().map(str::trim) {
                Some(s) if !s.is_empty() => {
                    let d = s.parse::<NaiveDate>().map_err(|_| invalid())?;
                    valid_year(chrono::Datelike::year(&d))?;
                    require(d >= Utc::now().date_naive(), invalid())?;
                    Some(d)
                }
                _ => None,
            };
            let row = q(
                "select login,number,active,status from employee where org=$1 and id=$2 for update",
            )
            .bind(org)
            .bind(id)
            .fetch_one(&mut *db)
            .await?;
            confirm_number(v, row.get("number"))?;
            require(
                row.get::<bool, _>("active") && row.get::<&str, _>("status") == "active",
                Error(409, "Приостановить можно только действующего сотрудника"),
            )?;
            q("update employee set status='suspended',leave_reason=$1,leave_until=$2,can_sign=false,version=version+1 where org=$3 and id=$4")
                .bind(reason)
                .bind(leave_until)
                .bind(org)
                .bind(id)
                .execute(&mut *db)
                .await?;
            // Close active sessions only if the person has no other active employment.
            if let Some(emp_login) = row.get::<Option<String>, _>("login")
                && !scalar::<_, bool>("select exists(select from employed where login=$1)")
                    .bind(&emp_login)
                    .fetch_one(&mut *db)
                    .await?
            {
                q("delete from session where profile in (select profile from device where login=$1)")
                    .bind(&emp_login)
                    .execute(&mut *db)
                    .await?;
                q("delete from challenge where profile in (select profile from device where login=$1)")
                    .bind(&emp_login)
                    .execute(&mut *db)
                    .await?;
            }
            done("Доступ сотрудника временно приостановлен", id)
        }
        ["employees", id, "resume"] => {
            u.allow(&["hr"])?;
            require(*id != u.person, denied())?;
            let updated = q(
                "update employee set status='active',leave_reason=NULL,leave_until=NULL,version=version+1
                 where org=$1 and id=$2 and active and status='suspended' returning id",
            )
            .bind(org)
            .bind(id)
            .fetch_optional(&mut *db)
            .await?;
            require(
                updated.is_some(),
                Error(409, "Сотрудник не находится в приостановке"),
            )?;
            done(
                "Сотрудник возвращён в штат без автовосстановления права подписи",
                id,
            )
        }
        ["cases", id, action @ ("correct" | "review")] => correct_case(db, u, id, action, v).await,
        ["cases", id, "director-approve"] => {
            u.allow(&["director"])?;
            let c_row = q("SELECT person FROM dismissal WHERE org=$1 AND id=$2")
                .bind(org)
                .bind(id)
                .fetch_optional(&mut *db)
                .await?
                .ok_or_else(missing)?;
            let emp_id: String = c_row.get("person");
            // Lock employee before dismissal to match worker::step and employments/cancel order.
            let e_row =
                q("SELECT login, name, active FROM employee WHERE org=$1 AND id=$2 FOR UPDATE")
                    .bind(org)
                    .bind(&emp_id)
                    .fetch_one(&mut *db)
                    .await?;
            let row = q("SELECT person, order_no, effective FROM dismissal
                  WHERE org=$1 AND id=$2 AND cancelled IS NULL AND corrected IS NULL
                    AND director_approved_at IS NULL
                  FOR UPDATE")
            .bind(org)
            .bind(id)
            .fetch_optional(&mut *db)
            .await?
            .ok_or(Error(409, "Заявка уже подтверждена или отменена"))?;
            let person: String = row.get("person");
            require(person != u.person, denied())?;
            require(
                e_row.get::<bool, _>("active"),
                Error(409, "Сотрудник уже не активен"),
            )?;
            let order_no: String = row.get("order_no");
            let effective: chrono::DateTime<Utc> = row.get("effective");
            let emp_login: Option<String> = e_row.get("login");
            let emp_name: String = e_row.get("name");
            q("UPDATE dismissal
                    SET director_approved_at=now(), director_approved_by=$3
                  WHERE org=$1 AND id=$2")
            .bind(org)
            .bind(id)
            .bind(actor)
            .execute(&mut *db)
            .await?;
            let immediate = effective <= Utc::now();
            q("UPDATE employee
                    SET fired=$1, order_no=$2, active=$3,
                        status=CASE WHEN $3 THEN status ELSE 'fired' END,
                        leave_reason=NULL, leave_until=NULL, version=version+1
                  WHERE org=$4 AND id=$5")
            .bind(effective)
            .bind(&order_no)
            .bind(!immediate)
            .bind(org)
            .bind(&person)
            .execute(&mut *db)
            .await?;
            if immediate {
                worker::offboard(&mut *db, org, &person, emp_login.as_deref()).await?;
            }
            let body = format!("{emp_name} · Приказ {order_no}");
            emit_notice(
                &mut *db,
                org,
                None,
                Some("hr"),
                "Директор подтвердил увольнение",
                &body,
                "dismissal",
                Some("cases"),
                Some(id),
            )
            .await?;
            let holder_body = format!("Приказ {order_no} подтверждён директором");
            emit_notice(
                db,
                org,
                Some(&person),
                None,
                "Начат процесс увольнения",
                &holder_body,
                "dismissal",
                Some("cases"),
                Some(id),
            )
            .await?;
            Ok((
                "Увольнение подтверждено. Процесс запущен",
                id.to_string(),
                json!({"caseId": id, "immediate": immediate}),
            ))
        }
        ["cases", id, "director-reject"] => {
            u.allow(&["director"])?;
            let reason = field(v, "comment")?;
            let row = q("SELECT person, order_no FROM dismissal
                  WHERE org=$1 AND id=$2 AND cancelled IS NULL AND corrected IS NULL
                    AND director_approved_at IS NULL
                  FOR UPDATE")
            .bind(org)
            .bind(id)
            .fetch_optional(&mut *db)
            .await?
            .ok_or(Error(409, "Заявка уже подтверждена или отменена"))?;
            let person: String = row.get("person");
            let order_no: String = row.get("order_no");
            q("UPDATE dismissal
                    SET cancelled=now(), cancelled_by=$3, cancel_reason=$4,
                        director_rejected_at=now(), director_rejected_by=$3,
                        director_reject_reason=$4
                  WHERE org=$1 AND id=$2")
            .bind(org)
            .bind(id)
            .bind(actor)
            .bind(reason)
            .execute(&mut *db)
            .await?;
            let emp_name: String = scalar("SELECT name FROM employee WHERE org=$1 AND id=$2")
                .bind(org)
                .bind(&person)
                .fetch_one(&mut *db)
                .await?;
            let body = format!("{emp_name} · Приказ {order_no}: {reason}");
            emit_notice(
                db,
                org,
                None,
                Some("hr"),
                "Директор отклонил увольнение",
                &body,
                "dismissal",
                Some("cases"),
                Some(id),
            )
            .await?;
            done("Заявка на увольнение отклонена", id)
        }
        ["cases", id, "confirm-security"] => {
            u.allow(&["security"])?;
            let row = q(
                "SELECT person, director_approved_at, cancelled, corrected FROM dismissal
                  WHERE org=$1 AND id=$2
                  FOR UPDATE",
            )
            .bind(org)
            .bind(id)
            .fetch_optional(&mut *db)
            .await?
            .ok_or(Error(404, "Дело об увольнении не найдено"))?;
            let cancelled: Option<chrono::DateTime<Utc>> = row.get("cancelled");
            let corrected: Option<chrono::DateTime<Utc>> = row.get("corrected");
            require(
                cancelled.is_none(),
                Error(409, "Увольнение отменено и не требует подтверждения ИБ"),
            )?;
            require(
                corrected.is_none(),
                Error(409, "Дело уже скорректировано и перенесено в архив"),
            )?;
            let approved: Option<chrono::DateTime<Utc>> = row.get("director_approved_at");
            require(
                approved.is_some(),
                Error(409, "Увольнение ещё не подтверждено директором"),
            )?;
            let person: String = row.get("person");
            let pending: bool = scalar(
                "SELECT EXISTS(SELECT FROM task WHERE case_id=$1 AND closed IS NULL)
                     OR EXISTS(SELECT FROM power WHERE org=$2 AND person=$3 AND status IN ('registering','revoking'))
                     OR EXISTS(SELECT FROM dismissal WHERE org=$2 AND id=$1 AND effective > now())",
            )
            .bind(id)
            .bind(org)
            .bind(&person)
            .fetch_one(&mut *db)
            .await?;
            require(
                !pending,
                Error(
                    409,
                    "Сначала закройте все задачи по увольнению и дождитесь ответа ФНС",
                ),
            )?;
            q("UPDATE dismissal
                 SET security_confirmed_at=coalesce(security_confirmed_at, now()),
                     security_confirmed_by=coalesce(security_confirmed_by, $3)
                 WHERE org=$1 AND id=$2")
            .bind(org)
            .bind(id)
            .bind(actor)
            .execute(&mut *db)
            .await?;
            let emp_name: String = scalar("SELECT name FROM employee WHERE org=$1 AND id=$2")
                .bind(org)
                .bind(&person)
                .fetch_one(&mut *db)
                .await?;
            let body = format!("{emp_name} · Все задачи ИБ закрыты");
            emit_notice(
                &mut *db,
                org,
                None,
                Some("hr"),
                "ИБ подтвердила закрытие задач",
                &body,
                "dismissal",
                Some("cases"),
                Some(id),
            )
            .await?;
            emit_notice(
                db,
                org,
                None,
                Some("director"),
                "ИБ подтвердила закрытие задач",
                &body,
                "dismissal",
                Some("cases"),
                Some(id),
            )
            .await?;
            done("Выполнение задач ИБ подтверждено", id)
        }
        ["cases", id, "t8-meta"] => {
            u.allow(&["hr"])?;
            let row = q("SELECT person, order_no FROM dismissal WHERE org=$1 AND id=$2 FOR UPDATE")
                .bind(org)
                .bind(id)
                .fetch_one(&mut *db)
                .await?;
            let person: String = row.get("person");
            let order_no: String = row.get("order_no");
            let ack_status = opt_field(v, "ackStatus")?;
            if let Some(st) = ack_status {
                require(
                    matches!(st, "pending" | "acknowledged" | "refused" | "impossible"),
                    invalid(),
                )?;
            }
            let ack_note = opt_field(v, "ackNote")?;
            let order_scan_ref = opt_field(v, "orderScanRef")?;
            let original_location = opt_field(v, "originalLocation")?;
            let paper_powers_returned = v.get("paperPowersReturned").and_then(V::as_bool);
            q("UPDATE dismissal
                  SET ack_status = coalesce($3, ack_status),
                      ack_note = coalesce($4, ack_note),
                      ack_at = CASE WHEN $3 IS NOT NULL AND $3 <> 'pending' THEN coalesce(ack_at, now()) ELSE ack_at END,
                      order_scan_ref = coalesce($5, order_scan_ref),
                      original_location = coalesce($6, original_location),
                      paper_powers_returned = coalesce($7, paper_powers_returned)
                WHERE org=$1 AND id=$2")
            .bind(org)
            .bind(id)
            .bind(ack_status)
            .bind(ack_note)
            .bind(order_scan_ref)
            .bind(original_location)
            .bind(paper_powers_returned)
            .execute(&mut *db)
            .await?;
            if let Some(scan_ref) = order_scan_ref {
                let title = format!("Приказ об увольнении (Т-8) № {order_no}");
                q("INSERT INTO hr_document(org,person,category,title,doc_number,file_name,storage_location,status,note,created_by)
                   VALUES($1,$2,'dismissal_order',$3,$4,$5,$6,'verified',$7,$8)")
                .bind(org)
                .bind(&person)
                .bind(&title)
                .bind(&order_no)
                .bind(scan_ref)
                .bind(original_location)
                .bind(ack_note)
                .bind(actor)
                .execute(&mut *db)
                .await?;
            }
            done("Данные приказа Т-8 обновлены", id)
        }
        ["employments", id, "cancel"] => {
            u.allow(&["hr"])?;
            require(*id != u.person, denied())?;
            let order = field(v, "orderNo")?;
            let reason = field(v, "reasonCode")?;
            let conflict = || {
                Error(
                    409,
                    "Можно отменить только будущий приказ с указанным номером",
                )
            };
            // Lock in the same order as the scheduled dismissal worker. Recheck
            // the wall clock after waiting for the employee lock.
            q("SELECT id FROM employee WHERE org=$1 AND id=$2 FOR UPDATE")
                .bind(org)
                .bind(id)
                .fetch_one(&mut *db)
                .await?;
            // Allow HR to cancel an unconfirmed dismissal request cleanly even if effective <= now().
            let unconfirmed: Option<String> = scalar(
                "UPDATE dismissal
                    SET cancelled=clock_timestamp(), cancelled_by=$4, cancel_reason=$5
                  WHERE org=$1 AND person=$2 AND order_no=$3
                    AND cancelled IS NULL AND corrected IS NULL
                    AND director_approved_at IS NULL
                  RETURNING id",
            )
            .bind(org)
            .bind(id)
            .bind(order)
            .bind(actor)
            .bind(reason)
            .fetch_optional(&mut *db)
            .await?;
            if let Some(case) = unconfirmed {
                return done("Заявка на увольнение отменена", &case);
            }
            q(
                "UPDATE employee SET fired=NULL, order_no=NULL, version=version+1
               WHERE org=$1 AND id=$2 AND order_no=$3 AND active AND fired>clock_timestamp()
               RETURNING id",
            )
            .bind(org)
            .bind(id)
            .bind(order)
            .fetch_optional(&mut *db)
            .await?
            .ok_or_else(conflict)?;
            let case: String = scalar(
                "UPDATE dismissal SET cancelled=clock_timestamp(),cancelled_by=$4,cancel_reason=$5
                 WHERE org=$1 AND person=$2 AND order_no=$3 AND cancelled IS NULL RETURNING id",
            )
            .bind(org)
            .bind(id)
            .bind(order)
            .bind(actor)
            .bind(reason)
            .fetch_optional(db)
            .await?
            .ok_or_else(conflict)?;
            done("Будущий приказ об увольнении отменён", &case)
        }
        ["employments", id, "dismiss"] => {
            u.allow(&["hr"])?;
            require(*id != u.person, denied())?;
            let order = field(v, "orderNo")?;
            let reason = field(v, "reasonCode")?;
            let when = match v["effectiveAt"].as_str() {
                Some(s) if !s.is_empty() => {
                    let dt = s.parse::<chrono::DateTime<Utc>>().map_err(|_| invalid())?;
                    valid_year(chrono::Datelike::year(&dt))?;
                    dt
                }
                _ => Utc::now(),
            };
            let row = q(
                "select login,name,number,order_no,version,active from employee where org=$1 and id=$2 for update",
            )
            .bind(org)
            .bind(id)
            .fetch_one(&mut *db)
            .await?;
            confirm_number(v, row.get("number"))?;
            if let Some((existing_id, existing_order, approved_at)) =
                sqlx::query_as::<_, (String, String, Option<chrono::DateTime<Utc>>)>(
                    "SELECT id, order_no, director_approved_at FROM dismissal
                      WHERE org=$1 AND person=$2 AND cancelled IS NULL AND corrected IS NULL",
                )
                .bind(org)
                .bind(id)
                .fetch_optional(&mut *db)
                .await?
            {
                require(
                    existing_order == order,
                    Error(409, "У сотрудника уже оформлена заявка на увольнение"),
                )?;
                let stage = if approved_at.is_none() {
                    "awaiting_director"
                } else if when > Utc::now() {
                    "scheduled"
                } else {
                    "in_progress"
                };
                return Ok((
                    "Заявка на увольнение уже оформлена",
                    existing_id.clone(),
                    json!({"caseId": existing_id, "stage": stage}),
                ));
            }
            require(row.get::<bool, _>("active"), invalid())?;
            require(
                version.is_empty()
                    || version.trim_matches('"') == row.get::<i32, _>("version").to_string(),
                Error(412, "Карточка изменилась. Обновите данные"),
            )?;
            let has_powers: bool = scalar(
                "SELECT EXISTS(SELECT FROM power WHERE org=$1 AND person=$2 AND status IN ('active','registering','revoking'))",
            )
            .bind(org)
            .bind(id)
            .fetch_one(&mut *db)
            .await?;
            let emp_name: String = row.get("name");
            if has_powers {
                let case: String = scalar(
                    "insert into dismissal(org,person,actor,reason,order_no,effective) values($1,$2,$3,$4,$5,$6) returning id",
                )
                .bind(org)
                .bind(id)
                .bind(actor)
                .bind(reason)
                .bind(order)
                .bind(when)
                .fetch_one(&mut *db)
                .await?;
                let body = format!("{emp_name} · Приказ {order}");
                emit_notice(
                    db,
                    org,
                    None,
                    Some("director"),
                    "Увольнение ждёт подтверждения",
                    &body,
                    "dismissal",
                    Some("sign"),
                    Some(&case),
                )
                .await?;
                Ok((
                    "Заявка на увольнение направлена директору",
                    case.clone(),
                    json!({"caseId": case, "stage": "awaiting_director", "directorRequired": true}),
                ))
            } else {
                let case: String = scalar(
                    "insert into dismissal(org,person,actor,reason,order_no,effective,director_approved_at,director_approved_by) values($1,$2,$3,$4,$5,$6,now(),'auto_no_powers') returning id",
                )
                .bind(org)
                .bind(id)
                .bind(actor)
                .bind(reason)
                .bind(order)
                .bind(when)
                .fetch_one(&mut *db)
                .await?;
                let emp_login: Option<String> = row.get("login");
                let immediate = when <= Utc::now();
                q("UPDATE employee
                        SET fired=$1, order_no=$2, active=$3,
                            status=CASE WHEN $3 THEN status ELSE 'fired' END,
                            leave_reason=NULL, leave_until=NULL, version=version+1
                      WHERE org=$4 AND id=$5")
                .bind(when)
                .bind(order)
                .bind(!immediate)
                .bind(org)
                .bind(id)
                .execute(&mut *db)
                .await?;
                if immediate {
                    worker::offboard(&mut *db, org, id, emp_login.as_deref()).await?;
                }
                let body = format!("{emp_name} · Приказ {order}");
                emit_notice(
                    &mut *db,
                    org,
                    None,
                    Some("hr"),
                    "Увольнение запущено",
                    &body,
                    "dismissal",
                    Some("cases"),
                    Some(&case),
                )
                .await?;
                let holder_body = format!("Приказ {order} принят в работу");
                emit_notice(
                    db,
                    org,
                    Some(id),
                    None,
                    "Начат процесс увольнения",
                    &holder_body,
                    "dismissal",
                    Some("cases"),
                    Some(&case),
                )
                .await?;
                Ok((
                    "Увольнение запущено без согласования директора (действующих доверенностей нет)",
                    case.clone(),
                    json!({"caseId": case, "stage": if immediate { "in_progress" } else { "scheduled" }, "directorRequired": false}),
                ))
            }
        }
        ["fns"] => {
            u.allow(&["security"])?;
            let mode = field(v, "mode")?;
            require(matches!(mode, "online" | "lost" | "offline"), invalid())?;
            q("UPDATE org SET fns_mode=$1 WHERE id=$2")
                .bind(mode)
                .bind(org)
                .execute(&mut *db)
                .await?;
            if mode == "online" {
                q(
                    "UPDATE operation SET due=now() WHERE org=$1 AND done IS NULL
                   AND kind IN ('sign','revoke') AND sync_status IN ('lost','offline')",
                )
                .bind(org)
                .execute(db)
                .await?;
            }
            done(
                match mode {
                    "online" => "Связь с имитатором ФНС восстановлена",
                    "offline" => "Имитатор ФНС недоступен",
                    _ => "Имитатор ФНС принимает документы без ответа",
                },
                mode,
            )
        }
        ["mandates"]
        | ["mandates", _, "resubmit"]
        | [
            "mandates",
            _,
            "manager-approve" | "manager-reject" | "forward" | "generate" | "withdraw"
            | "approve" | "return" | "reject",
        ]
        | [
            "powers",
            _,
            "sign" | "reject" | "revoke" | "request-revoke" | "revoke-reject" | "confirm-renewal",
        ] => powers::handle_mandates_and_powers(db, u, path, v, version).await,
        ["requests"] => {
            u.allow(&["employee", "warehouse", "accountant", "receiver", "manager"])?;
            let end = until(v)?;
            require((end - Utc::now().date_naive()).num_days() <= 90, invalid())?;
            let resource = field(v, "resource")?;
            require(["journal", "contract"].contains(&resource), invalid())?;
            if resource == "contract" {
                require(
                    scalar::<_, bool>(
                        "SELECT EXISTS(SELECT FROM elma_document WHERE org=$1 AND kind='contract')",
                    )
                    .bind(org)
                    .fetch_one(&mut *db)
                    .await?,
                    denied(),
                )?;
            }
            let reason = field(v, "reason")?;
            if let Some(id)=scalar::<_,String>("select id from request where person=$1 and resource=$2 and status in('granted','manager','security') and until_date>=current_date").bind(&u.person).bind(resource).fetch_optional(&mut *db).await?{return done("Заявка уже существует",&id)}
            let managed = scalar::<_, bool>(
                "SELECT EXISTS(SELECT FROM employee_supervisor WHERE org=$1 AND person=$2)",
            )
            .bind(org)
            .bind(&u.person)
            .fetch_one(&mut *db)
            .await?;
            let (stage, message) = if managed {
                ("manager", "Заявка передана руководителю")
            } else {
                ("security", "Заявка передана в ИБ")
            };
            let id: String = scalar(
                "INSERT INTO request(org,person,resource,reason,until_date,status)
                VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
            )
            .bind(org)
            .bind(&u.person)
            .bind(resource)
            .bind(reason)
            .bind(end)
            .bind(stage)
            .fetch_one(&mut *db)
            .await?;
            let res_label = if resource == "contract" {
                "Договор поставки"
            } else {
                "Журнал склада"
            };
            emit_notice(
                db,
                org,
                None,
                Some(stage),
                "Новая заявка на доступ",
                res_label,
                "access",
                Some("requests"),
                Some(&id),
            )
            .await?;
            done(message, &id)
        }
        ["requests", id, "decisions"] => {
            require(u.role != "director", denied())?;
            let r=q("select person,status,director,manager,resource from request where org=$1 and id=$2 and until_date>=current_date for update").bind(org).bind(id).fetch_one(&mut *db).await?;
            let holder: &str = r.get("person");
            employee(db, u, holder).await?;
            let st: &str = r.get("status");
            require(
                matches!(st, "manager" | "security"),
                Error(409, "Решение принято"),
            )?;
            require(
                st == u.role
                    && holder != u.person
                    && r.get::<Option<&str>, _>("director") != Some(actor)
                    && r.get::<Option<&str>, _>("manager") != Some(actor),
                denied(),
            )?;
            let supervisor = scalar::<_, String>(
                "SELECT supervisor_login FROM employee_supervisor WHERE org=$1 AND person=$2",
            )
            .bind(org)
            .bind(holder)
            .fetch_optional(&mut *db)
            .await?;
            if st == "manager" {
                require(supervisor.as_ref() == Some(actor), denied())?;
            } else {
                require(
                    supervisor.is_none()
                        || supervisor.as_deref() == r.get::<Option<&str>, _>("manager"),
                    Error(409, "Нужно согласование действующего руководителя"),
                )?;
            }
            let approved = v["approve"].as_bool().ok_or_else(invalid)?;
            let comment = if !approved {
                Some(field(v, "comment")?)
            } else {
                None
            };
            let next = if !approved {
                "rejected"
            } else if st == "manager" {
                "security"
            } else {
                "granted"
            };
            q("update request set status=$2,comment=$3,manager=case when status='manager' then $4 else manager end,director=case when status='director' then $4 else director end,security=case when status='security' then $4 else security end where id=$1").bind(id).bind(next).bind(comment).bind(actor).execute(&mut *db).await?;
            let req_res: &str = r.get("resource");
            let holder_title = if !approved {
                "Заявка на доступ отклонена"
            } else if next == "security" {
                "Руководитель согласовал доступ"
            } else {
                "Доступ выдан"
            };
            emit_notice(
                &mut *db,
                org,
                Some(holder),
                None,
                holder_title,
                comment.unwrap_or(req_res),
                "access",
                Some("requests"),
                Some(id),
            )
            .await?;
            if next == "security" {
                emit_notice(
                    db,
                    org,
                    None,
                    Some("security"),
                    "Заявка на доступ ждёт ИБ",
                    req_res,
                    "access",
                    Some("requests"),
                    Some(id),
                )
                .await?;
            }
            done(
                if !approved {
                    "Заявка отклонена"
                } else if next == "security" {
                    "Передано в ИБ"
                } else {
                    "Доступ выдан"
                },
                id,
            )
        }
        ["grants", id, "close"] => {
            q("update request set status='closed' where org=$1 and id=$2 and (person=$3 or $4) and status='granted' returning id").bind(org).bind(id).bind(&u.person).bind(u.role=="security").fetch_one(db).await?;
            done("Доступ закрыт", id)
        }
        ["devices", profile, "revoke"] => {
            u.allow(&["security", "sysadmin"])?;
            if u.role == "sysadmin" {
                require(scalar::<_,bool>(
                    "SELECT EXISTS(SELECT FROM device d JOIN employee e USING(login)
                       WHERE e.org=$1 AND d.profile=$2 AND d.login<>$3 AND NOT d.reserve
                       AND NOT EXISTS(SELECT FROM employed other WHERE other.login=d.login AND other.org<>e.org))"
                ).bind(org).bind(profile).bind(actor).fetch_one(&mut *db).await?,denied())?;
            }
            q("update device d set revoked=now(),checked=null from employee e where d.login=e.login and e.org=$1 and profile=$2 and d.login<>$3 and revoked is null returning profile").bind(org).bind(profile).bind(actor).fetch_one(&mut *db).await?;
            q("delete from session where profile=$1")
                .bind(profile)
                .execute(&mut *db)
                .await?;
            q("delete from challenge where profile=$1")
                .bind(profile)
                .execute(db)
                .await?;
            done("Отзыв ключа отправлен на шлюз", profile)
        }
        [
            "seals",
            _,
            "request" | "legal-confirm" | "receive" | "assign" | "lost" | "discrepancy",
        ] => seals::handle_seals(db, u, path, v).await,
        ["hr-documents"]
        | ["hr-documents", _, "sign-employee" | "sign-employer" | "verify"]
        | ["pd-changes"]
        | ["pd-changes", _, "review"]
        | ["authority-catalog"]
        | ["authority-catalog", _, "review"] => hr_docs::handle_hr_docs(db, u, path, v).await,
        _ => office(db, u, path, v).await,
    }
}
