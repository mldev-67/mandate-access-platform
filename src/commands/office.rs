use super::*;

// The organization row is locked by handle() for this whole command. Recheck
// the simulator and matching in-flight operations even for an old browser tab.
pub(super) async fn require_fns(db: &mut PgConnection, u: &User, person: &str, scope: &str) -> Result<()> {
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
pub(super) async fn office(db: &mut PgConnection, u: &User, path: &[&str], v: &V) -> Result<Outcome> {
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
