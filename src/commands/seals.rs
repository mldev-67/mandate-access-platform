use super::*;

pub(super) async fn handle_seals(
    db: &mut PgConnection,
    u: &User,
    path: &[&str],
    v: &V,
) -> Result<Outcome> {
    let org = &u.org;
    let actor = &u.login;
    match path {
        ["seals", id, "request"] => {
            require(!u.via_legal_link, denied())?;
            let row = q(
                "SELECT person, lost, custody_status, requested_by FROM seal WHERE org=$1 AND id=$2 FOR UPDATE",
            )
            .bind(org)
            .bind(id)
            .fetch_one(&mut *db)
            .await?;
            let holder: Option<String> = row.get("person");
            let lost: bool = row.get("lost");
            let custody: String = row.get("custody_status");
            let requested_by: Option<String> = row.get("requested_by");
            require(
                holder.is_none() && !lost && custody == "legal",
                Error(409, "Запросить можно только свободную печать из юротдела"),
            )?;
            require(
                requested_by.is_none(),
                Error(409, "На эту печать уже подана заявка"),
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
        _ => Err(missing()),
    }
}
