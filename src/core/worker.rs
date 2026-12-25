use super::*;
pub async fn run(db: PgPool) {
    // A mail timeout must not delay a power revocation. Independent consumers
    // skip each other's locked operations and share no process-local state.
    tokio::join!(fns_worker(&db), fns_worker(&db), local_worker(&db));
}
async fn fns_worker(db: &PgPool) {
    let mut tick = tokio::time::interval(std::time::Duration::from_millis(150));
    loop {
        tick.tick().await;
        if let Err(e) = sync_power(db).await {
            eprintln!("FNS: {}", e.1);
        }
    }
}
async fn local_worker(db: &PgPool) {
    let mut tick = tokio::time::interval(std::time::Duration::from_millis(300));
    loop {
        tick.tick().await;
        if let Err(e) = step(db).await {
            eprintln!("worker: {}", e.1);
        }
    }
}
pub async fn offboard(
    db: &mut PgConnection,
    org: &str,
    person: &str,
    login: Option<&str>,
) -> Result<()> {
    q("update mandate_request set stage='cancelled' where person=$1 and stage in('manager','legal','returned')")
        .bind(person)
        .execute(&mut *db)
        .await?;
    q("update request set status='closed' where org=$1 and person=$2 and status in('manager','director','security','granted')").bind(org).bind(person).execute(&mut *db).await?;
    q("update power set status='cancelled' where org=$1 and person=$2 and status='draft'")
        .bind(org)
        .bind(person)
        .execute(&mut *db)
        .await?;
    // A later HR correction must not resurrect access to previously shared files.
    q("DELETE FROM work_reader WHERE org=$1 AND (reader=$2 OR file_id IN (SELECT id FROM work_file WHERE owner=$2 AND org=$1))")
        .bind(org).bind(person).execute(&mut *db).await?;
    q("UPDATE work_meeting SET status='cancelled' WHERE org=$1 AND (host=$2 OR guest=$2) AND ends>now() AND status IN ('invited','accepted')")
        .bind(org).bind(person).execute(&mut *db).await?;
    let case: String = scalar(
        "SELECT id FROM dismissal WHERE person=$1 AND cancelled IS NULL AND corrected IS NULL",
    )
    .bind(person)
    .fetch_one(&mut *db)
    .await?;
    q("UPDATE elma_document SET reviewer_revoked_at=now()
       WHERE org=$1 AND reviewer=$2 AND reviewer_revoked_at IS NULL")
    .bind(org)
    .bind(person)
    .execute(&mut *db)
    .await?;
    q("INSERT INTO task(org,person,kind,object,case_id)
       SELECT org,person,'revoke',id,$3 FROM power WHERE org=$1 AND person=$2
          AND (status='revoking' OR (status='active' AND until_date>=current_date))
       UNION ALL SELECT org,person,'receive',id,$3 FROM seal WHERE org=$1 AND person=$2
       UNION ALL SELECT org,person,'return',id,$3 FROM equipment WHERE org=$1 AND person=$2
       ON CONFLICT DO NOTHING")
    .bind(org)
    .bind(person)
    .bind(&case)
    .execute(&mut *db)
    .await?;
    // Art. 189 Civil Code: queue counterparty notices ONLY for counterparties explicitly
    // linked to the departing employee, assigned to the client's dedicated legal team.
    let active_power: Option<String> = scalar(
        "SELECT id FROM power WHERE org=$1 AND person=$2
           AND status IN ('active','revoking','registering')
         ORDER BY created DESC LIMIT 1",
    )
    .bind(org)
    .bind(person)
    .fetch_optional(&mut *db)
    .await?;
    let linked_count = q(
        "INSERT INTO counterparty_notice(org,case_id,power_id,counterparty_id,status)
         SELECT ec.org,$3,$4,ec.counterparty_id,'pending'
         FROM employee_counterparty ec
         WHERE ec.org=$1 AND ec.person=$2
         ON CONFLICT (case_id, counterparty_id) DO NOTHING",
    )
    .bind(org)
    .bind(person)
    .bind(&case)
    .bind(&active_power)
    .execute(&mut *db)
    .await?
    .rows_affected();
    if linked_count > 0 {
        q("INSERT INTO task(org,person,kind,object,case_id)
           VALUES($1,$2,'notify_counterparty',$3,$3)
           ON CONFLICT DO NOTHING")
        .bind(org)
        .bind(person)
        .bind(&case)
        .execute(&mut *db)
        .await?;
    }
    // Always add an RPA / API-key / auto-signing check when the employee holds an MЧД
    // or login so an unattended robot cannot keep signing documents after dismissal.
    if active_power.is_some() || login.is_some() {
        q("INSERT INTO task(org,person,kind,object,case_id)
           VALUES($1,$2,'revoke_automation',$3,$3)
           ON CONFLICT DO NOTHING")
        .bind(org)
        .bind(person)
        .bind(&case)
        .execute(&mut *db)
        .await?;
    }
    q("INSERT INTO operation(org,kind,object,due,case_id) VALUES($1,'mail',$2,now(),$3)")
        .bind(org)
        .bind(person)
        .bind(case)
        .execute(&mut *db)
        .await?;
    // A person can leave two subsidiaries at once. Serialize the last-access
    // decision per account, not per employment.
    if let Some(login) = login {
        q("SELECT login FROM account WHERE login=$1 FOR NO KEY UPDATE")
            .bind(login)
            .fetch_one(&mut *db)
            .await?;
        if !scalar::<_, bool>("select exists(select from employed where login=$1)")
            .bind(login)
            .fetch_one(&mut *db)
            .await?
        {
            q("update device set revoked=now(),checked=null where login=$1 and revoked is null")
                .bind(login)
                .execute(&mut *db)
                .await?;
            q("DELETE FROM challenge WHERE profile IN (SELECT profile FROM device WHERE login=$1)")
                .bind(login)
                .execute(&mut *db)
                .await?;
            q("delete from session where profile in(select profile from device where login=$1)")
                .bind(login)
                .execute(&mut *db)
                .await?;
        }
    }
    audit(db, org, "Система", "Полномочия заблокированы", person).await
}
async fn step(pool: &PgPool) -> Result<()> {
    let mut tx = pool.begin().await?;
    let db = &mut *tx;
    if let Some((id, org, login)) = sqlx::query_as::<_, (String, String, Option<String>)>(
        "select id,org,login from due_dismissal limit 1",
    )
    .fetch_optional(&mut *db)
    .await?
    {
        tenant(db, &org).await?;
        q("select id from org where id=$1 for update")
            .bind(&org)
            .fetch_one(&mut *db)
            .await?;
        if q("update employee set active=false where id=$1 AND active AND fired<=now()")
            .bind(&id)
            .execute(&mut *db)
            .await?
            .rows_affected()
            == 1
        {
            offboard(db, &org, &id, login.as_deref()).await?;
        }
    }
    let op = sqlx::query_as::<_, (String, String, i32, String)>(
        "SELECT id,object,tries,org FROM operation WHERE kind='mail' AND done IS NULL
          AND due<=now() ORDER BY due LIMIT 1 FOR UPDATE SKIP LOCKED",
    )
    .fetch_optional(&mut *db)
    .await?;
    if let Some((op, obj, tries, office)) = op {
        tenant(db, &office).await?;
        let row = q("SELECT e.org,c.mailbox,c.phone,d.corrected FROM employee e
               JOIN operation o ON o.object=e.id AND o.org=e.org
               JOIN dismissal d ON d.id=o.case_id
               LEFT JOIN notice_contact c ON c.person=e.id AND c.disabled_at IS NULL
               WHERE o.id=$1 AND e.id=$2")
        .bind(&op)
        .bind(&obj)
        .fetch_one(&mut *db)
        .await?;
        let org: String = row.get("org");
        let corrected: Option<chrono::DateTime<Utc>> = row.get("corrected");
        let mailbox: Option<String> = row.get("mailbox");
        let phone: Option<String> = row.get("phone");
        if corrected.is_some() || (mailbox.is_none() && phone.is_none()) || tries >= 3 {
            let action = if corrected.is_some() {
                "Приказ исправлен"
            } else {
                "Нужно вручить лично"
            };
            q("UPDATE operation SET result=$2,done=now() WHERE id=$1")
                .bind(&op)
                .bind(action)
                .execute(&mut *db)
                .await?;
            audit(db, &org, "Система", action, &op).await?;
            tx.commit().await?;
            return Ok(());
        }
        if mailbox.is_none() && phone.is_some() {
            let action = "Отправлено учебное SMS";
            q("UPDATE operation SET result=$2,done=now(),tries=tries+1 WHERE id=$1")
                .bind(&op)
                .bind(action)
                .execute(&mut *db)
                .await?;
            audit(db, &org, "Система", action, &op).await?;
            tx.commit().await?;
            return Ok(());
        }
        q("update operation set due=now()+interval '30 seconds',tries=tries+1 where id=$1")
            .bind(&op)
            .execute(&mut *db)
            .await?;
        tx.commit().await?;
        let sent=crate::http_client().post("http://mail:8025/api/v1/send")
            .timeout(std::time::Duration::from_secs(4))
            .json(&json!({"From":{"Email":"hr@sever.net"},"To":[{"Email":mailbox}],
             "Subject":"Личный сертификат электронной подписи",
             "Text":"Права в организации закрыты. Личный сертификат остаётся у вас. По вопросу его отзыва обратитесь в выдавший его удостоверяющий центр. Учебное уведомление.",
             "Headers":{"X-Operation-ID":op}})).send().await;
        let mut tx = pool.begin().await?;
        let (action, terminal) = if sent.is_ok_and(|r| r.status().is_success()) {
            ("Доставлено в Mailpit", true)
        } else if tries >= 2 {
            ("Нужно вручить лично", true)
        } else {
            ("Повтор доставки", false)
        };
        let res = q(
            "UPDATE operation SET result=$2,done=CASE WHEN $3 THEN now() END,
             due=now()+make_interval(secs=>$4) WHERE id=$1 AND done IS NULL AND tries=$5",
        )
        .bind(&op)
        .bind(action)
        .bind(terminal)
        .bind(if tries == 0 { 5.0 } else { 30.0 })
        .bind(tries + 1)
        .execute(&mut *tx)
        .await?;
        if res.rows_affected() == 1 {
            audit(&mut tx, &org, "Система", action, &op).await?;
            if action == "Нужно вручить лично" {
                tenant(&mut tx, &org).await?;
                let body =
                    format!("Не удалось доставить письмо по делу {op} после повторных попыток");
                crate::commands::emit_notice(
                    &mut tx,
                    &org,
                    None,
                    Some("security"),
                    "Сбой отправки уведомления",
                    &body,
                    "incident",
                    Some("cases"),
                    None,
                )
                .await?;
            }
        }
        tx.commit().await?;
        return Ok(());
    }
    tx.commit().await?;
    Ok(())
}

fn retry_seconds(attempts: i32) -> i32 {
    match attempts {
        0 => 5,
        1 => 30,
        2 => 120,
        3 => 600,
        _ => 1800,
    }
}

async fn sync_power(pool: &PgPool) -> Result<()> {
    let mut tx = pool.begin().await?;
    let db = &mut *tx;
    // Keep the mode stable between lookup and commit. Other consumers can
    // work in the same office, but a mode switch waits for this attempt.
    let task = q(
        "SELECT o.id,o.org,o.kind,o.object,o.tries,o.sync_status,g.fns_mode
           FROM operation o JOIN org g ON o.org=g.id
          WHERE o.kind IN ('sign','revoke') AND o.done IS NULL AND o.due<=now()
          ORDER BY o.due,o.id LIMIT 1
          FOR SHARE OF g SKIP LOCKED FOR UPDATE OF o SKIP LOCKED",
    )
    .fetch_optional(&mut *db)
    .await?;
    let Some(task) = task else {
        tx.commit().await?;
        return Ok(());
    };
    let op: &str = task.get("id");
    let org: &str = task.get("org");
    tenant(db, org).await?;
    let kind: &str = task.get("kind");
    let obj: &str = task.get("object");
    let tries: i32 = task.get("tries");
    let mode: &str = task.get("fns_mode");
    let previous: &str = task.get("sync_status");
    let (expected, status, outcome) = if kind == "sign" {
        ("registering", "active", "Успешно зарегистрировано")
    } else {
        ("revoking", "revoked", "Отзыв подтверждён")
    };

    // The local simulator and the queue share PostgreSQL. The lost-response
    // branch commits the simulated receipt but deliberately leaves the power
    // pending. A restart can discover the original result by operation ID.
    let recovering_signature = kind == "sign" && previous == "offline";
    let receipt: Option<String> = if mode == "offline" || (recovering_signature && mode != "online")
    {
        None
    } else {
        let existing: Option<String> =
            scalar("SELECT result FROM fns_receipt WHERE operation_id=$1")
                .bind(op)
                .fetch_optional(&mut *db)
                .await?;
        if existing.is_some() {
            existing
        } else {
            if recovering_signature {
                // A failed send is not a delayed receipt. Check employment,
                // the signer and the signed scope before submitting it again.
                let current = scalar::<_, bool>(
                    "SELECT EXISTS(SELECT FROM power p
                       JOIN employed holder ON holder.org=p.org AND holder.id=p.person
                       JOIN employed signer ON signer.org=p.org AND signer.login=p.issued_by
                       JOIN mandate_request m ON p.id=m.power AND p.person=m.person AND m.org=p.org
                        WHERE p.id=$1 AND p.org=$2 AND p.status='registering'
                          AND signer.role='director' AND signer.cert>=current_date
                          AND p.until_date>=current_date AND m.scope=p.scope
                          AND m.until_date=p.until_date AND m.stage='xml' AND m.counsel IS NOT NULL
                          AND p.signature IS NOT NULL)",
                )
                .bind(obj)
                .bind(org)
                .fetch_one(&mut *db)
                .await?;
                if !current {
                    let reason = "Отправка отменена. Срок или полномочия изменились";
                    q(
                        "UPDATE power SET status='cancelled',receipt=$2,version=version+1
                       WHERE id=$1 AND status='registering'",
                    )
                    .bind(obj)
                    .bind(reason)
                    .execute(&mut *db)
                    .await?;
                    q(
                        "UPDATE operation SET sync_status='cancelled',done=now(),result=$2
                       WHERE id=$1",
                    )
                    .bind(op)
                    .bind(reason)
                    .execute(&mut *db)
                    .await?;
                    q("UPDATE fns_incident SET resolved=now() WHERE operation_id=$1")
                        .bind(op)
                        .execute(&mut *db)
                        .await?;
                    audit(db, org, "Имитатор ФНС", reason, obj).await?;
                    tx.commit().await?;
                    return Ok(());
                }
            }
            Some(
                scalar(
                    "INSERT INTO fns_receipt(operation_id,org,power,kind,result)
                 VALUES($1,$2,$3,$4,$5) RETURNING result",
                )
                .bind(op)
                .bind(org)
                .bind(obj)
                .bind(kind)
                .bind(outcome)
                .fetch_one(&mut *db)
                .await?,
            )
        }
    };
    if mode != "online" {
        let state = if receipt.is_some() || previous == "lost" {
            "lost"
        } else {
            "offline"
        };
        let issue = if state == "lost" {
            "Нет ответа ФНС. Ожидается сверка"
        } else {
            "ФНС недоступна. Документ в очереди"
        };
        q(
            "UPDATE operation SET sync_status=$2,tries=tries+1,result=$3,
              due=now()+make_interval(secs=>$4) WHERE id=$1",
        )
        .bind(op)
        .bind(state)
        .bind(issue)
        .bind(retry_seconds(tries) as f64)
        .execute(&mut *db)
        .await?;
        q("INSERT INTO fns_incident(operation_id,cause) VALUES ($1,$2)
           ON CONFLICT(operation_id) DO NOTHING")
        .bind(op)
        .bind(state)
        .execute(&mut *db)
        .await?;
        if previous != state {
            audit(db, org, "Имитатор ФНС", issue, obj).await?;
            let body = format!("{issue} · {obj}");
            crate::commands::emit_notice(
                db,
                org,
                None,
                Some("security"),
                "Сбой связи с ФНС",
                &body,
                "fns",
                Some("cases"),
                Some(obj),
            )
            .await?;
        }
        tx.commit().await?;
        return Ok(());
    }
    let result = receipt.ok_or(Error(503, "Нет подтверждения операции"))?;
    let person: String = scalar(
        "SELECT e.id FROM employee e JOIN power p ON p.person=e.id
         WHERE p.id=$1 AND p.org=$2 AND p.status=$3 FOR UPDATE OF e",
    )
    .bind(obj)
    .bind(org)
    .bind(expected)
    .fetch_one(&mut *db)
    .await?;
    q("UPDATE power SET status=$1,receipt=$2,version=version+1 WHERE id=$3")
        .bind(status)
        .bind(format!("{result} · {op}"))
        .bind(obj)
        .execute(&mut *db)
        .await?;
    if kind == "sign" {
        q("INSERT INTO task(org,person,kind,object,case_id)
           SELECT p.org,p.person,'revoke',p.id,c.id FROM power p JOIN dismissal c ON c.person=p.person
           WHERE p.id=$1 AND c.corrected IS NULL AND c.cancelled IS NULL
             AND NOT EXISTS(SELECT FROM employed WHERE id=$2)
           ON CONFLICT DO NOTHING")
            .bind(obj).bind(person).execute(&mut *db).await?;
    } else {
        q("UPDATE task SET closed=now() WHERE kind='revoke' AND object=$1 AND closed IS NULL")
            .bind(obj)
            .execute(&mut *db)
            .await?;
    }
    q("UPDATE operation SET sync_status='confirmed',done=now(),result=$2,tries=tries+1 WHERE id=$1")
        .bind(op).bind(&result).execute(&mut *db).await?;
    q("UPDATE fns_incident SET resolved=now() WHERE operation_id=$1")
        .bind(op)
        .execute(&mut *db)
        .await?;
    audit(db, org, "Имитатор ФНС", &result, obj).await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retries_back_off_but_do_not_stop() {
        assert_eq!(
            [0, 1, 2, 3, 4, 50].map(retry_seconds),
            [5, 30, 120, 600, 1800, 1800]
        );
    }
}
