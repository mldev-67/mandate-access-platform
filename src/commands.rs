use super::*;
use sqlx::Connection;
pub(crate) fn field<'a>(v: &'a V, k: &str) -> Result<&'a str> {
    v[k].as_str()
        .map(str::trim)
        .filter(|x| !x.is_empty() && x.len() <= 500 && !x.chars().any(char::is_control))
        .ok_or_else(invalid)
}
pub(crate) fn opt_field<'a>(v: &'a V, k: &str) -> Result<Option<&'a str>> {
    match v.get(k) {
        None | Some(V::Null) => Ok(None),
        Some(val) => {
            let s = val.as_str().ok_or_else(invalid)?.trim();
            if s.is_empty() {
                return Ok(None);
            }
            require(
                s.len() <= 500 && !s.chars().any(char::is_control),
                invalid(),
            )?;
            Ok(Some(s))
        }
    }
}
fn confirm_number(v: &V, number: &str) -> Result<()> {
    require(
        v["confirmNumber"].as_str().map(str::trim) == Some(number),
        Error(
            422,
            "Табельный номер не совпадает. Сверьте компанию и карточку сотрудника.",
        ),
    )
}
fn validate_email(raw: &str) -> Result<String> {
    let s = raw.trim();
    if !(5..=120).contains(&s.len()) || s.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(invalid());
    }
    let Some((local, domain)) = s.split_once('@') else {
        return Err(invalid());
    };
    if local.is_empty()
        || domain.is_empty()
        || domain.contains('@')
        || !domain.contains('.')
        || domain.starts_with('.')
        || domain.ends_with('.')
        || domain.contains("..")
    {
        return Err(invalid());
    }
    Ok(s.to_owned())
}

fn validate_phone(v: &V) -> Result<Option<String>> {
    let Some(raw) = v["phone"].as_str() else {
        return Ok(None);
    };
    let s = raw.trim();
    if s.is_empty() {
        return Ok(None);
    }
    let tail = s.strip_prefix('+').unwrap_or(s);
    if !(7..=20).contains(&tail.len())
        || !tail
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b' ' | b'-' | b'(' | b')'))
    {
        return Err(invalid());
    }
    Ok(Some(s.to_owned()))
}

fn revision(v: &V) -> Result<i32> {
    v["revision"]
        .as_i64()
        .and_then(|n| i32::try_from(n).ok())
        .filter(|n| *n > 0)
        .ok_or_else(invalid)
}
pub(crate) fn valid_year(year: i32) -> Result<()> {
    require(
        (2000..=2100).contains(&year),
        Error(422, "Укажите корректный год (4 цифры, 2000–2100)"),
    )
}
fn until(v: &V) -> Result<NaiveDate> {
    let d = field(v, "until")?
        .parse::<NaiveDate>()
        .map_err(|_| invalid())?;
    valid_year(chrono::Datelike::year(&d))?;
    require(d >= Utc::now().date_naive(), invalid())?;
    Ok(d)
}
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

// Never include untrusted route segments or the submitted body in denial logs.
fn command_name(parts: &[&str]) -> &'static str {
    match parts {
        ["alerts", "read"] => "Чтение уведомлений",
        ["workspace", ..] => "Общение и файлы",
        ["notifications", _, "handed"] => "Вручение уведомления",
        ["accounts", _, "logout"] => "Завершение сеансов",
        ["accounts", _, "reset-2fa"] => "Сброс второго фактора (2FA)",
        ["me", "contact"] => "Личные контакты",
        ["units", _, "disband"] => "Расформирование подразделения",
        ["units", _, "delete"] => "Удаление подразделения",
        ["units", ..] => "Управление отделами",
        ["employees", _, "transfer"] => "Перевод сотрудника",
        ["employees"] => "Приём сотрудника",
        ["employees", _, "certificate"] => "Учёт сертификата",
        ["cases", _, "correct"] => "Исправление увольнения",
        ["cases", _, "review"] => "Проверка исправления увольнения",
        ["cases", _, "director-approve"] => "Подтверждение увольнения директором",
        ["cases", _, "director-reject"] => "Отклонение увольнения директором",
        ["cases", _, "confirm-security"] => "Подтверждение задач ИБ",
        ["cases", _, "t8-meta"] => "Данные приказа Т-8",
        ["employees", _, "suspend"] => "Приостановка сотрудника",
        ["employees", _, "resume"] => "Возврат сотрудника в штат",
        ["employments", _, "cancel"] => "Отмена приказа",
        ["employments", _, "dismiss"] => "Увольнение сотрудника",
        ["fns"] => "Настройка имитатора ФНС",
        ["mandates"] => "Заявка на МЧД",
        ["mandates", _, "manager-approve"] => "Согласование МЧД руководителем",
        ["mandates", _, "manager-reject"] => "Отклонение МЧД руководителем",
        ["mandates", _, "resubmit"] => "Повторная подача заявки на МЧД",
        ["mandates", _, "withdraw"] => "Отзыв заявки на МЧД",
        ["mandates", _, "return"] => "Возврат заявки на МЧД",
        ["mandates", _, "reject"] => "Отказ в выдаче МЧД",
        ["mandates", _, _] => "Проверка заявки на МЧД",
        ["powers", _, "sign"] => "Подписание МЧД",
        ["powers", _, "reject"] => "Возврат МЧД",
        ["powers", _, "revoke"] => "Отзыв МЧД",
        ["powers", _, "confirm-renewal"] => "Подтверждение продления МЧД",
        ["hr-documents"] | ["hr-documents", _, _] => "Кадровые документы",
        ["pd-changes"] | ["pd-changes", _, "review"] => "Изменение персональных данных",
        ["authority-catalog"] | ["authority-catalog", _, "review"] => "Реестр полномочий",
        ["requests"] => "Заявка на доступ",
        ["requests", _, "decisions"] => "Согласование доступа",
        ["grants", _, "close"] => "Закрытие доступа",
        ["devices", _, "revoke"] => "Отзыв профиля VPN",
        ["seals", _, _] => "Учёт печати",
        ["resources", "approval", "approve"] => "Согласование закупки",
        ["resources", "contract", "sign"] => "Подписание договора",
        ["shipment", _] => "Обработка поставки",
        ["network", "toggle"] => "Управление офисной сетью",
        ["tickets", ..] => "Обращение в поддержку",
        ["equipment", ..] => "Учёт техники",
        _ => "Команда портала",
    }
}

pub async fn handle(
    State(pool): State<PgPool>,
    Path((org, path)): Path<(String, String)>,
    h: HeaderMap,
    Json(data): Json<V>,
) -> Result<Response> {
    let key = header(&h, "idempotency-key");
    require(!key.is_empty() && key.len() < 120, invalid())?;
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
    let reply = if let Some((old, reply)) = sqlx::query_as::<_, (String, V)>(
        "select hash,reply from commands where actor=$1 and key=$2",
    )
    .bind(&u.login)
    .bind(key)
    .fetch_optional(&mut *db)
    .await?
    {
        require(
            old == hash,
            Error(409, "Этот ключ использован для другой команды"),
        )?;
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
            emit_notice(
                &mut *db,
                org,
                None,
                Some("security"),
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
            let emp_name: String = row.get("name");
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
                json!({"caseId": case, "stage": "awaiting_director"}),
            ))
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
            let row = q("select * from power where org=$1 and id=$2 for update")
                .bind(org)
                .bind(id)
                .fetch_one(&mut *db)
                .await?;
            let holder: &str = row.get("person");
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
                db,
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
            let r=q("select * from request where org=$1 and id=$2 and until_date>=current_date for update").bind(org).bind(id).fetch_one(&mut *db).await?;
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
        ["seals", id, "request"] => {
            require(!u.via_legal_link, denied())?;
            let row = q(
                "SELECT person, lost, custody_status FROM seal WHERE org=$1 AND id=$2 FOR UPDATE",
            )
            .bind(org)
            .bind(id)
            .fetch_one(&mut *db)
            .await?;
            let holder: Option<String> = row.get("person");
            let lost: bool = row.get("lost");
            let custody: String = row.get("custody_status");
            require(
                holder.is_none() && !lost && custody == "legal",
                Error(409, "Запросить можно только свободную печать из юротдела"),
            )?;
            q("UPDATE seal SET requested_by=$3, requested_at=now() WHERE org=$1 AND id=$2")
                .bind(org)
                .bind(id)
                .bind(actor)
                .execute(&mut *db)
                .await?;
            let body = format!("Печать {id} · Запросил(а) {actor}");
            emit_notice(
                &mut *db,
                org,
                None,
                Some("hr"),
                "Запрос на выдачу печати",
                &body,
                "seal",
                Some("seals"),
                Some(id),
            )
            .await?;
            emit_notice(
                db,
                org,
                None,
                Some("legal"),
                "Запрос на выдачу печати",
                &body,
                "seal",
                Some("seals"),
                Some(id),
            )
            .await?;
            done("Запрос на печать отправлен", id)
        }
        ["seals", id, "legal-confirm"] => {
            u.allow(&["legal"])?;
            let row = q("SELECT custody_status FROM seal WHERE org=$1 AND id=$2 FOR UPDATE")
                .bind(org)
                .bind(id)
                .fetch_one(&mut *db)
                .await?;
            let custody: String = row.get("custody_status");
            require(
                custody == "returned_hr",
                Error(
                    409,
                    "Юротдел может подтвердить только печать, принятую кадрами",
                ),
            )?;
            q("UPDATE seal
                  SET custody_status='legal', legal_confirmed_at=now(), legal_confirmed_by=$3,
                      discrepancy_note=NULL
                WHERE org=$1 AND id=$2")
            .bind(org)
            .bind(id)
            .bind(actor)
            .execute(&mut *db)
            .await?;
            let act: String = scalar(
                "INSERT INTO act(org,seal,person,kind,actor) VALUES($1,$2,$3,'Приёмка (юротдел)',$4) RETURNING id",
            )
            .bind(org)
            .bind(id)
            .bind(&u.person)
            .bind(actor)
            .fetch_one(&mut *db)
            .await?;
            Ok(("Приёмка (юротдел)", id.to_string(), json!({"act": act})))
        }
        [
            "seals",
            id,
            action @ ("receive" | "assign" | "lost" | "discrepancy"),
        ] => {
            u.allow(&["hr"])?;
            let holder: Option<String> =
                scalar("select person from seal where org=$1 and id=$2 for update")
                    .bind(org)
                    .bind(id)
                    .fetch_one(&mut *db)
                    .await?;
            let (kind, person, next, custody_status, comment_opt) = match *action {
                "assign" => {
                    require(holder.is_none(), Error(409, "Сначала примите печать"))?;
                    let p = field(v, "person")?;
                    employee(db, u, p).await?;
                    ("Выдача", p.to_owned(), Some(p), "issued", None)
                }
                "receive" => (
                    "Возврат (кадры)",
                    holder.clone().ok_or_else(invalid)?,
                    None,
                    "returned_hr",
                    None,
                ),
                "discrepancy" => {
                    let comment = field(v, "comment")?;
                    (
                        "Расхождение",
                        holder.clone().unwrap_or_else(|| u.person.clone()),
                        holder.as_deref(),
                        "missing",
                        Some(comment),
                    )
                }
                _ => (
                    "Утрата",
                    holder.clone().ok_or_else(invalid)?,
                    holder.as_deref(),
                    "lost",
                    None,
                ),
            };
            match *action {
                "assign" => {
                    q("UPDATE seal SET person=$2, lost=false, custody_status=$3,
                          requested_by=NULL, requested_at=NULL,
                          received_hr_at=NULL, received_hr_by=NULL,
                          legal_confirmed_at=NULL, legal_confirmed_by=NULL,
                          discrepancy_note=NULL
                        WHERE org=$4 AND id=$1")
                    .bind(id)
                    .bind(next)
                    .bind(custody_status)
                    .bind(org)
                    .execute(&mut *db)
                    .await?;
                }
                "receive" => {
                    q("UPDATE seal SET person=NULL, lost=false, custody_status=$2,
                          received_hr_at=now(), received_hr_by=$3, discrepancy_note=NULL
                        WHERE org=$4 AND id=$1")
                    .bind(id)
                    .bind(custody_status)
                    .bind(actor)
                    .bind(org)
                    .execute(&mut *db)
                    .await?;
                }
                "discrepancy" => {
                    q("UPDATE seal SET custody_status=$2, discrepancy_note=$3
                        WHERE org=$4 AND id=$1")
                    .bind(id)
                    .bind(custody_status)
                    .bind(comment_opt)
                    .bind(org)
                    .execute(&mut *db)
                    .await?;
                }
                _ => {
                    q("UPDATE seal SET person=$2, lost=true, custody_status=$3
                        WHERE org=$4 AND id=$1")
                    .bind(id)
                    .bind(next)
                    .bind(custody_status)
                    .bind(org)
                    .execute(&mut *db)
                    .await?;
                }
            }
            let act: String = scalar(
                "insert into act(org,seal,person,kind,actor) values($1,$2,$3,$4,$5) returning id",
            )
            .bind(org)
            .bind(id)
            .bind(&person)
            .bind(kind)
            .bind(actor)
            .fetch_one(&mut *db)
            .await?;
            if *action == "receive" {
                q("update task set closed=now() where object=$1 and kind='receive' and closed is null")
                    .bind(id)
                    .execute(&mut *db)
                    .await?;
            }
            let seal_title = match *action {
                "assign" => "Выдана печать",
                "receive" => "Возврат печати принят кадрами",
                "discrepancy" => "Расхождение при возврате печати",
                _ => "Утрата печати",
            };
            let seal_body = format!("Печать {id}");
            emit_notice(
                &mut *db,
                org,
                Some(&person),
                None,
                seal_title,
                &seal_body,
                "seal",
                Some("seals"),
                Some(id),
            )
            .await?;
            if *action == "receive" {
                let legal_body =
                    format!("Печать {id} принята кадрами — подтвердите приёмку на хранение");
                emit_notice(
                    db,
                    org,
                    None,
                    Some("legal"),
                    "Печать ожидает приёмки юротделом",
                    &legal_body,
                    "seal",
                    Some("seals"),
                    Some(id),
                )
                .await?;
            } else if *action == "discrepancy" {
                let note = comment_opt.unwrap_or("");
                let disc_body = format!("Печать {id}: {note}");
                emit_notice(
                    &mut *db,
                    org,
                    None,
                    Some("legal"),
                    "Расхождение при возврате печати",
                    &disc_body,
                    "seal",
                    Some("seals"),
                    Some(id),
                )
                .await?;
                emit_notice(
                    db,
                    org,
                    None,
                    Some("security"),
                    "Расхождение при возврате печати",
                    &disc_body,
                    "seal",
                    Some("seals"),
                    Some(id),
                )
                .await?;
            } else if *action == "lost" {
                let sec_body = format!("Печать {id} отмечена утраченной");
                emit_notice(
                    &mut *db,
                    org,
                    None,
                    Some("legal"),
                    "Утрата печати",
                    &sec_body,
                    "seal",
                    Some("seals"),
                    Some(id),
                )
                .await?;
                emit_notice(
                    db,
                    org,
                    None,
                    Some("security"),
                    "Утрата печати",
                    &sec_body,
                    "seal",
                    Some("seals"),
                    Some(id),
                )
                .await?;
            }
            Ok((kind, id.to_string(), json!({"act":act})))
        }
        ["hr-documents"] => {
            require(!u.via_legal_link, denied())?;
            let category = field(v, "category")?;
            require(
                matches!(
                    category,
                    "hire_scan"
                        | "employment_contract"
                        | "pd_change"
                        | "dismissal_order"
                        | "unit_disband_order"
                        | "order"
                        | "other"
                ),
                invalid(),
            )?;
            let target_person: Option<String> = if u.role == "hr" {
                opt_field(v, "person")?.map(str::to_owned)
            } else {
                require(category == "hire_scan", denied())?;
                Some(u.person.clone())
            };
            if let Some(ref p) = target_person {
                require(
                    scalar::<_, bool>("SELECT EXISTS(SELECT FROM employee WHERE org=$1 AND id=$2)")
                        .bind(org)
                        .bind(p)
                        .fetch_one(&mut *db)
                        .await?,
                    missing(),
                )?;
            }
            let title = field(v, "title")?;
            let doc_number = opt_field(v, "docNumber")?;
            let file_name = opt_field(v, "fileName")?;
            let storage_location = opt_field(v, "storageLocation")?;
            let note = opt_field(v, "note")?;
            let id: String = scalar(
                "INSERT INTO hr_document(org,person,category,title,doc_number,file_name,storage_location,status,note,created_by)
                 VALUES($1,$2,$3,$4,$5,$6,$7,'draft',$8,$9) RETURNING id",
            )
            .bind(org)
            .bind(&target_person)
            .bind(category)
            .bind(title)
            .bind(doc_number)
            .bind(file_name)
            .bind(storage_location)
            .bind(note)
            .bind(actor)
            .fetch_one(&mut *db)
            .await?;
            if u.role != "hr" {
                emit_notice(
                    db,
                    org,
                    None,
                    Some("hr"),
                    "Загружен скан документа при приёме",
                    title,
                    "hr_document",
                    Some("hrdocs"),
                    Some(&id),
                )
                .await?;
            } else if let Some(ref p) = target_person
                && category == "employment_contract"
            {
                emit_notice(
                    db,
                    org,
                    Some(p),
                    None,
                    "Трудовой договор направлен на подпись",
                    title,
                    "hr_document",
                    Some("hrdocs"),
                    Some(&id),
                )
                .await?;
            }
            done("Кадровый документ зарегистрирован", &id)
        }
        ["hr-documents", id, "sign-employee"] => {
            require(!u.via_legal_link, denied())?;
            let row = q("SELECT person, title FROM hr_document WHERE org=$1 AND id=$2 FOR UPDATE")
                .bind(org)
                .bind(id)
                .fetch_one(&mut *db)
                .await?;
            let person: Option<String> = row.get("person");
            let title: String = row.get("title");
            require(person.as_deref() == Some(u.person.as_str()), denied())?;
            q("UPDATE hr_document
                  SET employee_signed_at=now(),
                      status=CASE WHEN employer_signed_at IS NOT NULL THEN 'signed' ELSE 'employee_signed' END
                WHERE org=$1 AND id=$2")
            .bind(org)
            .bind(id)
            .execute(&mut *db)
            .await?;
            emit_notice(
                db,
                org,
                None,
                Some("hr"),
                "Документ подписан сотрудником",
                &title,
                "hr_document",
                Some("hrdocs"),
                Some(id),
            )
            .await?;
            done("Документ подписан сотрудником", id)
        }
        ["hr-documents", id, "sign-employer"] => {
            u.allow(&["director", "hr"])?;
            let row = q("SELECT person, title FROM hr_document WHERE org=$1 AND id=$2 FOR UPDATE")
                .bind(org)
                .bind(id)
                .fetch_one(&mut *db)
                .await?;
            let person: Option<String> = row.get("person");
            let title: String = row.get("title");
            q("UPDATE hr_document
                  SET employer_signed_at=now(), employer_signer=$3,
                      status=CASE WHEN employee_signed_at IS NOT NULL THEN 'signed' ELSE 'employer_signed' END
                WHERE org=$1 AND id=$2")
            .bind(org)
            .bind(id)
            .bind(actor)
            .execute(&mut *db)
            .await?;
            if let Some(p) = person {
                emit_notice(
                    db,
                    org,
                    Some(&p),
                    None,
                    "Документ подписан работодателем",
                    &title,
                    "hr_document",
                    Some("hrdocs"),
                    Some(id),
                )
                .await?;
            }
            done("Документ подписан работодателем", id)
        }
        ["hr-documents", id, "verify"] => {
            u.allow(&["hr"])?;
            q("UPDATE hr_document
                  SET verified_by=$3, verified_at=now(), status='verified'
                WHERE org=$1 AND id=$2 RETURNING id")
            .bind(org)
            .bind(id)
            .bind(actor)
            .fetch_one(&mut *db)
            .await?;
            done("Документ сверен кадрами", id)
        }
        ["pd-changes"] => {
            require(!u.via_legal_link, denied())?;
            let field_name = field(v, "fieldName")?;
            let new_value = field(v, "newValue")?;
            let reason = field(v, "reason")?;
            let scan_ref = opt_field(v, "scanRef")?;
            let adv2_required = v["adv2Required"].as_bool().unwrap_or(false);
            let adv2_status = "none";
            let id: String = scalar(
                "INSERT INTO pd_change_request(org,person,field_name,new_value,reason,scan_ref,adv2_required,adv2_status)
                 VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
            )
            .bind(org)
            .bind(&u.person)
            .bind(field_name)
            .bind(new_value)
            .bind(reason)
            .bind(scan_ref)
            .bind(adv2_required)
            .bind(adv2_status)
            .fetch_one(&mut *db)
            .await?;
            let body = format!("{field_name}: {reason}");
            emit_notice(
                db,
                org,
                None,
                Some("hr"),
                "Запрос на изменение ПДн",
                &body,
                "pd_change",
                Some("hrdocs"),
                Some(&id),
            )
            .await?;
            done("Запрос на изменение ПДн направлен в кадры", &id)
        }
        ["pd-changes", id, "review"] => {
            u.allow(&["hr"])?;
            let action = field(v, "action")?;
            require(
                matches!(action, "clarify" | "approve" | "reject"),
                invalid(),
            )?;
            let comment = opt_field(v, "comment")?;
            let adv2_status = opt_field(v, "adv2Status")?;
            if let Some(st) = adv2_status {
                require(matches!(st, "none" | "submitted" | "done"), invalid())?;
            }
            let adv2_note = opt_field(v, "adv2Note")?;
            let adv2_req = v.get("adv2Required").and_then(V::as_bool);
            let row = q(
                "SELECT person, field_name, new_value, reason FROM pd_change_request
                  WHERE org=$1 AND id=$2 FOR UPDATE",
            )
            .bind(org)
            .bind(id)
            .fetch_one(&mut *db)
            .await?;
            let person: String = row.get("person");
            let field_name: String = row.get("field_name");
            let new_value: String = row.get("new_value");
            let next_status = match action {
                "clarify" => "clarify",
                "approve" => "approved",
                _ => "rejected",
            };
            if action == "approve"
                && matches!(field_name.to_lowercase().as_str(), "name" | "фио" | "fio")
            {
                // Only 'name' may be automatically updated; SNILS number is NEVER altered.
                q("UPDATE employee SET name=$3, version=version+1 WHERE org=$1 AND id=$2")
                    .bind(org)
                    .bind(&person)
                    .bind(&new_value)
                    .execute(&mut *db)
                    .await?;
            }
            q("UPDATE pd_change_request
                  SET status=$3,
                      hr_comment=coalesce($4, hr_comment),
                      adv2_required=coalesce($5, adv2_required),
                      adv2_status=coalesce($6, adv2_status),
                      adv2_note=coalesce($7, adv2_note),
                      reviewed_by=$8,
                      reviewed_at=now()
                WHERE org=$1 AND id=$2")
            .bind(org)
            .bind(id)
            .bind(next_status)
            .bind(comment)
            .bind(adv2_req)
            .bind(adv2_status)
            .bind(adv2_note)
            .bind(actor)
            .execute(&mut *db)
            .await?;
            let title = match action {
                "approve" => "Изменение ПДн одобрено",
                "clarify" => "Кадры запросили уточнение по ПДн",
                _ => "Изменение ПДн отклонено",
            };
            let body = comment.or(adv2_note).unwrap_or(&field_name).to_string();
            emit_notice(
                db,
                org,
                Some(&person),
                None,
                title,
                &body,
                "pd_change",
                Some("hrdocs"),
                Some(id),
            )
            .await?;
            done(title, id)
        }
        ["authority-catalog"] => {
            u.allow(&["legal"])?;
            let title = field(v, "title")?;
            let scope = field(v, "scope")?;
            let allowed_actions = opt_field(v, "allowedActions")?;
            let doc_categories = opt_field(v, "docCategories")?;
            let exclusions = opt_field(v, "exclusions")?;
            let basis = opt_field(v, "basis")?;
            let id: String = scalar(
                "INSERT INTO authority_catalog(org,title,scope,allowed_actions,doc_categories,exclusions,basis,status,proposed_by)
                 VALUES($1,$2,$3,$4,$5,$6,$7,'pending_director',$8) RETURNING id",
            )
            .bind(org)
            .bind(title)
            .bind(scope)
            .bind(allowed_actions)
            .bind(doc_categories)
            .bind(exclusions)
            .bind(basis)
            .bind(actor)
            .fetch_one(&mut *db)
            .await?;
            emit_notice(
                db,
                org,
                None,
                Some("director"),
                "Новое полномочие на утверждение",
                title,
                "authority",
                Some("catalog"),
                Some(&id),
            )
            .await?;
            done("Полномочие направлено директору на утверждение", &id)
        }
        ["authority-catalog", id, "review"] => {
            u.allow(&["director"])?;
            let approve = v["approve"].as_bool().ok_or_else(invalid)?;
            let row = q("SELECT title FROM authority_catalog WHERE org=$1 AND id=$2 AND status='pending_director' FOR UPDATE")
                .bind(org)
                .bind(id)
                .fetch_optional(&mut *db)
                .await?
                .ok_or(Error(409, "Позиция реестра уже рассмотрена"))?;
            let title: String = row.get("title");
            let next = if approve { "active" } else { "rejected" };
            q("UPDATE authority_catalog SET status=$3, approved_by=$4, approved_at=now() WHERE org=$1 AND id=$2")
                .bind(org)
                .bind(id)
                .bind(next)
                .bind(actor)
                .execute(&mut *db)
                .await?;
            let notice_title = if approve {
                "Полномочие утверждено директором"
            } else {
                "Полномочие отклонено директором"
            };
            emit_notice(
                db,
                org,
                None,
                Some("legal"),
                notice_title,
                &title,
                "authority",
                Some("catalog"),
                Some(id),
            )
            .await?;
            done(notice_title, id)
        }
        _ => office(db, u, path, v).await,
    }
}
// The organization row is locked by handle() for this whole command. Recheck
// the simulator and matching in-flight operations even for an old browser tab.
async fn require_fns(db: &mut PgConnection, u: &User, person: &str, scope: &str) -> Result<()> {
    let allowed = scalar::<_, bool>(
        "SELECT g.fns_mode='online' AND NOT EXISTS(
           SELECT FROM power p WHERE p.org=g.id AND p.person=$2 AND p.scope=$3
           AND (p.status IN ('registering','revoking') OR (p.status='active' AND p.receipt IS NULL)
             OR EXISTS(SELECT FROM operation o WHERE o.object=p.id AND o.done IS NULL)))
         FROM org g WHERE g.id=$1",
    )
    .bind(&u.org)
    .bind(person)
    .bind(scope)
    .fetch_optional(db)
    .await?;
    require(
        allowed == Some(true),
        Error(503, "Нет подтверждения ФНС. Подписание временно недоступно"),
    )
}

async fn require_online(db: &mut PgConnection, u: &User) -> Result<()> {
    require(
        scalar("SELECT online FROM org WHERE id=$1")
            .bind(&u.org)
            .fetch_one(db)
            .await?,
        Error(503, "Офис недоступен"),
    )
}
async fn office(db: &mut PgConnection, u: &User, path: &[&str], v: &V) -> Result<Outcome> {
    match path {
        ["resources", "approval", "approve"] => {
            let already: bool = scalar(
                "SELECT approved_at IS NOT NULL FROM elma_rights
                 WHERE org=$1 AND person=$2 AND kind='approval'",
            )
            .bind(&u.org)
            .bind(&u.person)
            .fetch_optional(&mut *db)
            .await?
            .ok_or_else(denied)?;
            require(!already, Error(409, "Документ уже согласован"))?;
            require_online(db, u).await?;
            q("UPDATE elma_document SET approved_at=now()
               WHERE org=$1 AND kind='approval' AND reviewer=$2 AND author<>$2
               AND approved_at IS NULL RETURNING kind")
            .bind(&u.org)
            .bind(&u.person)
            .fetch_one(db)
            .await?;
            done("Заявка на закупку согласована", "№ 81")
        }
        ["resources", "contract", "sign"] => {
            require_fns(db, u, &u.person, "Договоры поставки").await?;
            require_online(db, u).await?;
            let power: String = scalar(
                "SELECT signing_power FROM elma_rights
                 WHERE org=$1 AND person=$2 AND kind='contract' AND signing_power IS NOT NULL",
            )
            .bind(&u.org)
            .bind(&u.person)
            .fetch_optional(&mut *db)
            .await?
            .ok_or(Error(403, "Нужны действующие ЭП, МЧД и право подписи"))?;
            q("update shipment set signer=$1,power=$2,stage=1 where stage=0 returning id")
                .bind(&u.person)
                .bind(power)
                .fetch_optional(db)
                .await?
                .ok_or(Error(409, "Договор уже подписан"))?;
            done("Договор подписан", "№ 18")
        }
        ["shipment", action] => {
            let stage: i32 = scalar("select stage from shipment for update")
                .fetch_one(&mut *db)
                .await?;
            let next = match (*action, stage, u.role.as_str()) {
                ("ship", 1, "warehouse") => {
                    q("update shipment set stock=stock-32 where stock>=32 returning id")
                        .fetch_one(&mut *db)
                        .await?;
                    2
                }
                ("accept", 2, "receiver") => {
                    let n = v["quantity"].as_i64().ok_or_else(invalid)?;
                    require((0..=32).contains(&n), invalid())?;
                    q("update shipment set received=$1,act=$2")
                        .bind(n as i32)
                        .bind(field(v, "act")?)
                        .execute(&mut *db)
                        .await?;
                    if n == 32 { 4 } else { 3 }
                }
                ("adjust", 3, "warehouse") => {
                    q("update shipment set act=act||' / '||$1")
                        .bind(field(v, "act")?)
                        .execute(&mut *db)
                        .await?;
                    4
                }
                ("check", 4, "accountant") => {
                    q("update shipment set checked_by=$1")
                        .bind(&u.person)
                        .execute(&mut *db)
                        .await?;
                    5
                }
                ("finish", 5, "director")
                    if scalar::<_, bool>("SELECT can_finish_shipment FROM org WHERE id=$1")
                        .bind(&u.org)
                        .fetch_one(&mut *db)
                        .await? =>
                {
                    6
                }
                _ => return Err(denied()),
            };
            q("update shipment set stage=$1")
                .bind(next)
                .execute(db)
                .await?;
            done(
                [
                    "",
                    "Подписание",
                    "Отгрузка",
                    "Расхождение",
                    "Приёмка согласована",
                    "Сверка",
                    "Поставка закрыта",
                ][next as usize],
                "ПОСТ-001",
            )
        }
        ["network", "toggle"] => {
            u.allow(&["security"])?;
            q("update org set online=not online where id=$1")
                .bind(&u.org)
                .execute(db)
                .await?;
            done("Статус учебного узла изменён", &u.org)
        }
        ["tickets"] => {
            let kind = field(v, "kind")?;
            let subject = field(v, "subject")?;
            let id: String = scalar(
                "insert into ticket(org,person,subject,kind) values($1,$2,$3,$4) returning id",
            )
            .bind(&u.org)
            .bind(&u.person)
            .bind(subject)
            .bind(kind)
            .fetch_one(&mut *db)
            .await?;
            let body = format!("{kind} · {subject}");
            emit_notice(
                db,
                &u.org,
                None,
                Some("it"),
                "Новое обращение в поддержку",
                &body,
                "ticket",
                Some("tickets"),
                Some(&id),
            )
            .await?;
            done("Обращение принято", &id)
        }
        ["tickets", id, "resolve"] => {
            u.allow(&["it"])?;
            let row = q("update ticket set result=$3,assignee=$4 where org=$1 and id=$2 and result is null and person<>$5 returning person, kind")
                .bind(&u.org)
                .bind(id)
                .bind(field(v, "result")?)
                .bind(&u.login)
                .bind(&u.person)
                .fetch_one(&mut *db)
                .await?;
            let author: String = row.get("person");
            let kind: String = row.get("kind");
            let body = format!("{kind} · Получен ответ поддержки");
            emit_notice(
                db,
                &u.org,
                Some(&author),
                None,
                "Ответ на обращение в поддержку",
                &body,
                "ticket",
                Some("tickets"),
                Some(id),
            )
            .await?;
            done("Обращение закрыто", id)
        }
        ["equipment"] => {
            u.allow(&["it"])?;
            let person = field(v, "person")?;
            employee(db, u, person).await?;
            let id = field(v, "serial")?;
            q("insert into equipment(org,id,person,label) values($1,$2,$3,$4) on conflict(id) do update set person=excluded.person where equipment.org=$1 and equipment.person is null returning id").bind(&u.org).bind(id).bind(person).bind(field(v,"label")?).fetch_one(db).await?;
            done("Техника выдана", id)
        }
        ["equipment", id, "return"] => {
            u.allow(&["it"])?;
            q("update equipment set person=null where org=$1 and id=$2 and person is not null returning id").bind(&u.org).bind(id).fetch_one(&mut *db).await?;
            q("update task set closed=now() where org=$1 and kind='return' and object=$2")
                .bind(&u.org)
                .bind(id)
                .execute(db)
                .await?;
            done("Техника возвращена", id)
        }
        _ => Err(missing()),
    }
}

async fn notify_submitter(
    db: &mut PgConnection,
    org: &str,
    holder: &str,
    submitted_by: Option<&str>,
    title: &str,
    body: &str,
    req: &str,
) -> Result<()> {
    if let Some(sub_login) = submitted_by
        && let Some(sub_person) =
            scalar::<_, String>("SELECT id FROM employee WHERE org=$1 AND login=$2 LIMIT 1")
                .bind(org)
                .bind(sub_login)
                .fetch_optional(&mut *db)
                .await?
        && sub_person != holder
    {
        emit_notice(
            db,
            org,
            Some(&sub_person),
            None,
            title,
            body,
            "mandate",
            Some("mandates"),
            Some(req),
        )
        .await?;
    }
    Ok(())
}

async fn remember_return(db: &mut PgConnection, u: &User, id: &str, comment: &str) -> Result<()> {
    q(
        "INSERT INTO mandate_return(mandate,revision,org,reviewer,comment,previous_version)
       SELECT id,revision,org,$3,$4,to_jsonb(m) FROM mandate_request m WHERE id=$1 AND org=$2",
    )
    .bind(id)
    .bind(&u.org)
    .bind(&u.login)
    .bind(comment)
    .execute(db)
    .await?;
    Ok(())
}

// A completed dismissal stays in the ledger. Corrections can restore an
// appointment, never a previously granted authorization or used VPN key.
async fn correct_case(
    db: &mut PgConnection,
    u: &User,
    case_id: &str,
    action: &str,
    v: &V,
) -> Result<Outcome> {
    u.allow(if action == "correct" {
        &["hr"]
    } else {
        &["security"]
    })?;
    let row = q(
        "SELECT e.id,e.login,e.number FROM dismissal c JOIN employee e
               ON c.org=e.org AND c.person=e.id AND c.order_no=e.order_no
               WHERE c.id=$1 AND c.org=$2 AND c.cancelled IS NULL AND c.corrected IS NULL
               AND e.fired<=now() AND NOT e.active FOR UPDATE OF e,c",
    )
    .bind(case_id)
    .bind(&u.org)
    .fetch_optional(&mut *db)
    .await?
    .ok_or(Error(
        409,
        "Нужен действующий приказ об уже проведённом увольнении",
    ))?;
    let person: &str = row.get("id");
    let login: Option<String> = row.get("login");
    require(login.as_deref() != Some(u.login.as_str()), denied())?;
    if action == "correct" {
        confirm_number(v, row.get("number"))?;
        let number = field(v, "correctionNo")?;
        let reason = field(v, "reasonCode")?;
        q("INSERT INTO correction(org,case_id,number,reason,submitted_by) VALUES($1,$2,$3,$4,$5)")
            .bind(&u.org)
            .bind(case_id)
            .bind(number)
            .bind(reason)
            .bind(&u.login)
            .execute(db)
            .await?;
        return done("Исправление отправлено на проверку ИБ", case_id);
    }
    let correction = q("SELECT id,submitted_by,number FROM correction
                      WHERE org=$1 AND case_id=$2 AND status='pending' FOR UPDATE")
    .bind(&u.org)
    .bind(case_id)
    .fetch_optional(&mut *db)
    .await?
    .ok_or(Error(409, "Нет исправления на проверке"))?;
    require(
        correction.get::<&str, _>("submitted_by") != u.login,
        denied(),
    )?;
    if v.get("correctionNo").is_some() {
        require(
            field(v, "correctionNo")? == correction.get::<&str, _>("number"),
            Error(409, "Заявка на исправление изменилась"),
        )?;
    }
    let approve = v["approve"].as_bool().ok_or_else(invalid)?;
    let comment = if approve && v["comment"].as_str().is_none_or(|s| s.trim().is_empty()) {
        None
    } else {
        Some(field(v, "comment")?)
    };
    let mut profile: Option<String> = None;
    if approve {
        let pending: bool = scalar(
            "SELECT EXISTS(SELECT FROM task WHERE case_id=$1 AND closed IS NULL)
                 OR EXISTS(SELECT FROM power WHERE person=$2
                      AND (status IN ('registering','revoking')
                      OR (status='active' AND until_date>=current_date)))",
        )
        .bind(case_id)
        .bind(person)
        .fetch_one(&mut *db)
        .await?;
        require(
            !pending,
            Error(
                409,
                "Дождитесь квитанции об отзыве МЧД и закройте задачи по возврату имущества",
            ),
        )?;
        if let Some(ref login) = login {
            q("SELECT login FROM account WHERE login=$1 FOR NO KEY UPDATE")
                .bind(login)
                .fetch_one(&mut *db)
                .await?;
        }
        q("UPDATE dismissal SET corrected=now() WHERE id=$1")
            .bind(case_id)
            .execute(&mut *db)
            .await?;
        q(
            "UPDATE elma_document SET reviewer_revoked_at=coalesce(reviewer_revoked_at,now())
           WHERE org=$1 AND reviewer=$2",
        )
        .bind(&u.org)
        .bind(person)
        .execute(&mut *db)
        .await?;
        q(
            "UPDATE employee SET active=true,status='active',leave_reason=NULL,leave_until=NULL,order_no=NULL,fired=NULL,can_sign=false,
           role='employee',version=version+1 WHERE id=$1",
        )
        .bind(person)
        .execute(&mut *db)
        .await?;
        q("UPDATE request SET status='closed' WHERE person=$1 AND status IN ('granted','manager','director','security')")
            .bind(person).execute(&mut *db).await?;
        if let Some(ref login) = login {
            q("DELETE FROM challenge WHERE profile IN (SELECT profile FROM device WHERE login=$1)")
                .bind(login)
                .execute(&mut *db)
                .await?;
            q("DELETE FROM session WHERE profile IN (SELECT profile FROM device WHERE login=$1)")
                .bind(login)
                .execute(&mut *db)
                .await?;
            profile = scalar(
                "UPDATE device SET reserve=false,revoked=NULL,confirmed=false,checked=NULL
                 WHERE login=$1 AND profile=$1||'-replacement' AND reserve AND revoked IS NOT NULL
                 AND NOT EXISTS(SELECT FROM device WHERE login=$1 AND revoked IS NULL)
                 RETURNING profile",
            )
            .bind(login)
            .fetch_optional(&mut *db)
            .await?;
            if let Some(ref issued) = profile {
                audit(db, &u.org, &u.login, "Выдан новый профиль VPN", issued).await?;
            }
        }
    }
    let status = if approve { "approved" } else { "rejected" };
    q("UPDATE correction SET status=$2,reviewer=$3,reviewed=now(),comment=$4,replacement_profile=$5
       WHERE id=$1")
        .bind(correction.get::<i64,_>("id")).bind(status).bind(&u.login).bind(comment).bind(&profile)
        .execute(db).await?;
    let message = if approve {
        "Кадровая запись восстановлена без прежних полномочий"
    } else {
        "Исправление отклонено"
    };
    Ok((
        message,
        case_id.to_string(),
        json!({"correctionStatus":status,"replacementProfile":profile}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn denial_log_never_copies_user_input() {
        assert_eq!(
            command_name(&["powers", "private-id", "sign"]),
            "Подписание МЧД"
        );
        assert_eq!(
            command_name(&["shipment", "private-text"]),
            "Обработка поставки"
        );
        assert_eq!(
            command_name(&["mandates", "private-id", "withdraw"]),
            "Отзыв заявки на МЧД"
        );
        assert_eq!(
            command_name(&["mandates", "private-id", "reject"]),
            "Отказ в выдаче МЧД"
        );
        assert_eq!(
            command_name(&["mandates", "private-id", "manager-approve"]),
            "Согласование МЧД руководителем"
        );
        assert_eq!(
            command_name(&["accounts", "private-id", "reset-2fa"]),
            "Сброс второго фактора (2FA)"
        );
        assert_eq!(
            command_name(&["units", "private-id", "disband"]),
            "Расформирование подразделения"
        );
        assert_eq!(command_name(&["private-route"]), "Команда портала");
    }
    #[test]
    fn until_rejects_out_of_range_years() {
        for bad in ["20260-01-01", "202600-01-01", "1999-12-31", "2101-01-01"] {
            assert!(
                matches!(until(&json!({"until": bad})), Err(Error(422, _))),
                "expected 422 for {bad}"
            );
        }
        let ok = (Utc::now().date_naive() + chrono::Duration::days(7))
            .format("%Y-%m-%d")
            .to_string();
        assert!(until(&json!({"until": ok})).is_ok());
    }
    #[test]
    fn dismissal_requires_the_exact_employee_number() {
        let expected = "ДЕМО-0148";
        assert!(confirm_number(&json!({"confirmNumber":" ДЕМО-0148 "}), expected).is_ok());
        for v in [
            json!({}),
            json!({"confirmNumber":148}),
            json!({"confirmNumber":"ДЕМО-148"}),
            json!({"confirmNumber":"ДЕМО-0149"}),
            json!({"confirmNumber":"Анна Ветрова"}),
        ] {
            assert!(matches!(confirm_number(&v, expected), Err(Error(422, _))));
        }
    }
    #[test]
    fn revision_is_positive_and_cannot_wrap_to_a_valid_value() {
        assert!(matches!(revision(&json!({"revision":1})), Ok(1)));
        for n in [0_i64, -1, 4_294_967_297] {
            assert!(revision(&json!({"revision":n})).is_err());
        }
    }
    #[test]
    fn contact_validation_accepts_standard_email_and_optional_phone() {
        assert!(matches!(
            validate_email("  user.name+1@company.ru "),
            Ok(s) if s == "user.name+1@company.ru"
        ));
        for bad in [
            "",
            "a@b",
            "bad email@test.ru",
            "@test.ru",
            "user@.ru",
            "user@ru.",
            "a@b..c",
            "a@b@c.ru",
        ] {
            assert!(validate_email(bad).is_err(), "expected error for {bad}");
        }
        assert!(matches!(validate_phone(&json!({})), Ok(None)));
        assert!(matches!(validate_phone(&json!({"phone": "   "})), Ok(None)));
        assert!(matches!(
            validate_phone(&json!({"phone": "+7 (900) 123-45-67"})),
            Ok(Some(s)) if s == "+7 (900) 123-45-67"
        ));
        for bad in ["123", "+7abc1234567", "+123456789012345678901"] {
            assert!(
                validate_phone(&json!({"phone": bad})).is_err(),
                "expected error for {bad}"
            );
        }
    }
}
