use super::*;

pub async fn list(
    State(pool): State<PgPool>,
    Path(org): Path<String>,
    h: HeaderMap,
) -> Result<Json<V>> {
    let mut db = pool.begin().await?;
    let u = user(&mut db, &h, &org, false).await?;
    u.allow(&["hr"])?;
    tenant(&mut db, &org).await?;
    let records=scalar::<_,V>(
        "SELECT jsonb_build_object('id',o.id,'name',e.name,'number',e.number,'order',d.order_no,
         'state',o.result,'tries',o.tries,'handed',o.handed_at,'by',o.handed_by,'reference',o.handover_ref,
         'hasSms',EXISTS(SELECT FROM notice_contact c WHERE c.person=e.id AND c.phone IS NOT NULL AND c.disabled_at IS NULL))
         FROM operation o JOIN dismissal d ON d.id=o.case_id
         JOIN employee e ON e.id=d.person AND e.org=d.org
         WHERE o.kind='mail' AND o.org=$1 AND d.org=$1 AND d.cancelled IS NULL AND d.corrected IS NULL
         ORDER BY o.handed_at NULLS FIRST, o.created DESC"
    ).bind(org).fetch_all(&mut *db).await?;
    db.commit().await?;
    Ok(Json(json!(records)))
}

pub async fn handed(
    db: &mut PgConnection,
    u: &User,
    id: &str,
    v: &V,
) -> Result<(&'static str, String, V)> {
    u.allow(&["hr"])?;
    let reference = v["reference"].as_str().unwrap_or("").trim();
    require(
        (2..=64).contains(&reference.chars().count()) && !reference.chars().any(char::is_control),
        invalid(),
    )?;
    let result = q(
        "UPDATE operation o SET handed_at=now(),handed_by=$3,handover_ref=$4,
       done=coalesce(o.done,now()),result='Вручено лично'
       FROM dismissal d WHERE o.case_id=d.id AND o.id=$1 AND o.org=$2 AND d.org=$2
       AND d.cancelled IS NULL AND d.corrected IS NULL AND o.kind='mail' AND o.handed_at IS NULL
       AND (o.done IS NOT NULL OR o.tries>=3)",
    )
    .bind(id)
    .bind(&u.org)
    .bind(&u.login)
    .bind(reference)
    .execute(db)
    .await?;
    require(
        result.rows_affected() == 1,
        Error(409, "Проверьте состояние уведомления"),
    )?;
    Ok((
        "Кадры подтвердили вручение уведомления",
        id.to_owned(),
        json!({}),
    ))
}
