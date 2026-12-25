use super::*;

pub(super) async fn notify_submitter(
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

pub(super) async fn remember_return(db: &mut PgConnection, u: &User, id: &str, comment: &str) -> Result<()> {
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
pub(super) async fn correct_case(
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
