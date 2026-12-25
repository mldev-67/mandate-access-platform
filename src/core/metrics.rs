use super::*;

pub async fn access(State(pool): State<PgPool>, h: HeaderMap) -> Result<StatusCode> {
    let mut db = pool.acquire().await?;
    let (login, _) = auth::session(&mut db, &h, false).await?;
    let allowed: bool =
        scalar("SELECT EXISTS(SELECT FROM employed WHERE login=$1 AND role IN ('security','dba'))")
            .bind(login)
            .fetch_one(&mut *db)
            .await?;
    require(allowed, denied())?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn metrics(State(pool): State<PgPool>) -> Result<String> {
    let rows = sqlx::query_as::<_, (String,i64)>(
        "SELECT 'employees', count(*) FROM employed
         UNION ALL SELECT 'sessions',count(*) FROM session WHERE seen>now()-interval '30 minutes' AND issued>now()-interval '8 hours'
         UNION ALL SELECT 'fns_pending',count(*) FROM operation WHERE kind IN ('sign','revoke') AND done IS NULL
         UNION ALL SELECT 'fns_incidents',count(*) FROM fns_incident WHERE resolved IS NULL
         UNION ALL SELECT 'vpn_unconfirmed',count(*) FROM device WHERE NOT reserve AND (checked IS NULL OR checked<now()-interval '60 seconds' OR (revoked IS NOT NULL AND confirmed))
         UNION ALL SELECT 'tasks',count(*) FROM task WHERE closed IS NULL
         UNION ALL SELECT 'notices_pending',count(*) FROM operation WHERE kind='mail' AND handed_at IS NULL AND (done IS NULL OR result='Нужно вручить лично')
         UNION ALL SELECT 'last_backup_seconds',coalesce(extract(epoch from max(created))::bigint,0) FROM backup_report WHERE verified
         UNION ALL SELECT 'journal_attempts_1h',count(*) FROM security_log.audit WHERE created>now()-interval '1 hour' AND action LIKE 'Попытка %журнал%'"
    ).fetch_all(&pool).await?;
    Ok(rows
        .into_iter()
        .map(|(key, value)| format!("# TYPE sever_{key} gauge\nsever_{key} {value}\n"))
        .collect())
}
