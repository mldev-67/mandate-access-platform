use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Redirect, Response},
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use chrono::{NaiveDate, Utc};
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
use sqlx::{PgConnection, PgPool, Row, query as q, query_scalar as scalar};
use std::collections::HashMap;
use uuid::Uuid;
mod admin;
mod assistant;
#[path = "core/auth.rs"]
mod auth;
mod commands;
mod counterparty;
mod enroll;
mod hr_moves;
mod leave;
#[path = "core/metrics.rs"]
mod metrics;
#[path = "core/notify.rs"]
mod notify;
#[path = "core/worker.rs"]
mod worker;
#[path = "core/read.rs"]
mod read;
mod workspace;
type Result<T> = std::result::Result<T, Error>;
struct Error(u16, &'static str);
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (
            StatusCode::from_u16(self.0).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            [(
                axum::http::header::CONTENT_TYPE,
                "application/json; charset=utf-8",
            )],
            Json(json!({"code":self.0,"message":self.1,"requestId":uid()})),
        )
            .into_response()
    }
}
impl From<sqlx::Error> for Error {
    fn from(e: sqlx::Error) -> Self {
        if matches!(e, sqlx::Error::RowNotFound) {
            return missing();
        }
        if e.as_database_error()
            .is_some_and(|e| e.is_unique_violation())
        {
            return Error(409, "Эта запись уже существует");
        }
        eprintln!("database: {e}");
        Error(500, "Операция не выполнена")
    }
}
impl From<reqwest::Error> for Error {
    fn from(_: reqwest::Error) -> Self {
        Error(503, "Служба временно недоступна")
    }
}
fn uid() -> String {
    Uuid::new_v4().to_string()
}
pub(crate) fn http_client() -> &'static reqwest::Client {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(5))
            .pool_max_idle_per_host(8)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("failed to build shared HTTP client")
    })
}
fn digest(s: &str) -> String {
    B64.encode(Sha256::digest(s.as_bytes()))
}
fn denied() -> Error {
    Error(403, "Доступ закрыт")
}
fn missing() -> Error {
    Error(404, "Запись не найдена")
}
fn invalid() -> Error {
    Error(422, "Проверьте поля и сроки")
}
fn require(ok: bool, err: Error) -> Result<()> {
    if ok { Ok(()) } else { Err(err) }
}
fn header<'a>(h: &'a HeaderMap, name: &str) -> &'a str {
    h.get(name)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
}
async fn audit(
    db: &mut PgConnection,
    org: &str,
    login: &str,
    action: &str,
    id: &str,
) -> Result<()> {
    q("INSERT INTO security_log.audit(org,actor,action,object) VALUES ($1,$2,$3,$4)")
        .bind(org)
        .bind(login)
        .bind(action)
        .bind(id)
        .execute(db)
        .await?;
    Ok(())
}
#[tokio::main]
async fn main() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let db = PgPool::connect(&std::env::var("DATABASE_URL")?).await?;
    if std::env::args().nth(1).as_deref() == Some("migrate") {
        return migrate(db).await;
    }
    let safe: bool = scalar(
        "SELECT current_user='portal_web' AND NOT rolsuper AND NOT rolbypassrls
       AND NOT has_schema_privilege('public','CREATE')
       AND NOT has_table_privilege('security_log.audit','DELETE,UPDATE,TRUNCATE')
       AND row_security_active('public.employee') FROM pg_roles WHERE rolname=current_user",
    )
    .fetch_one(&db)
    .await?;
    if !safe {
        return Err("Unsafe serving role or missing tenant policy".into());
    }
    tokio::spawn(worker::run(db.clone()));
    let app = routes().with_state(db);
    axum::serve(tokio::net::TcpListener::bind("0.0.0.0:8080").await?, app).await?;
    Ok(())
}
async fn tenant(db: &mut PgConnection, org: &str) -> Result<()> {
    q("SELECT set_config('sever.org',$1,true), set_config('sever.scope','',true)")
        .bind(org)
        .execute(db)
        .await?;
    Ok(())
}
async fn tenant_or_all(db: &mut PgConnection, u: &User) -> Result<()> {
    if u.all_orgs && u.role == "security" {
        q("SELECT set_config('sever.org','',true), set_config('sever.scope','all',true)")
            .execute(db)
            .await?;
        Ok(())
    } else {
        tenant(db, &u.org).await
    }
}
async fn migrate(db: PgPool) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let mut tx = db.begin().await?;
    q("select pg_advisory_xact_lock(1511)")
        .execute(&mut *tx)
        .await?;
    sqlx::raw_sql(include_str!("sql/schema.sql"))
        .execute(&mut *tx)
        .await?;
    for item in serde_json::from_slice::<Vec<V>>(&std::fs::read("/users/subjects.json")?)? {
        q("insert into account values ($1,$2) on conflict do nothing")
            .bind(item["username"].as_str())
            .bind(item["id"].as_str())
            .execute(&mut *tx)
            .await?;
    }
    for item in serde_json::from_slice::<Vec<V>>(&std::fs::read("/users/profiles.json")?)? {
        q("INSERT INTO device(profile,login,ip,pub,reserve,revoked)
           VALUES ($1,$2,$3,$4,$5,CASE WHEN $5 THEN now() END) ON CONFLICT DO NOTHING")
        .bind(item["profile"].as_str())
        .bind(item["username"].as_str())
        .bind(item["ip"].as_str())
        .bind(item["pub"].as_str())
        .bind(
            item["profile"]
                .as_str()
                .is_some_and(|p| p.ends_with("-replacement")),
        )
        .execute(&mut *tx)
        .await?;
    }
    let meridian = std::env::var("SEVER_DATASET").as_deref() == Ok("meridian");
    if meridian {
        sqlx::raw_sql(include_str!("sql/admin.sql"))
            .execute(&mut *tx)
            .await?;
        sqlx::raw_sql(include_str!("sql/meridian_seed.sql"))
            .execute(&mut *tx)
            .await?;
    } else {
        sqlx::raw_sql(include_str!("sql/seed.sql"))
            .execute(&mut *tx)
            .await?;
        sqlx::raw_sql(include_str!("sql/admin.sql"))
            .execute(&mut *tx)
            .await?;
    }
    sqlx::raw_sql(include_str!("sql/workspace.sql"))
        .execute(&mut *tx)
        .await?;
    sqlx::raw_sql(include_str!("sql/isolation.sql"))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}
fn routes() -> Router<PgPool> {
    use axum::routing::{MethodFilter, on};
    let changes = MethodFilter::POST
        .or(MethodFilter::PUT)
        .or(MethodFilter::DELETE)
        .or(MethodFilter::PATCH);
    Router::new()
        .route("/internal/metrics", get(metrics::metrics))
        .route("/internal/monitor", get(metrics::access))
        .route("/api/v1/orgs/{org}/assistant", post(assistant::suggest))
        .route("/api/v1/orgs/{org}/notifications", get(notify::list))
        .route(
            "/api/v1/orgs/{org}/security-report",
            get(read::security_report),
        )
        .route("/enroll/vpn", post(enroll::redeem))
        .route(
            "/api/v1/orgs/{org}/vpn-invites",
            get(enroll::list).post(enroll::create),
        )
        .route(
            "/api/v1/orgs/{org}/vpn-invites/{id}/revoke",
            post(enroll::revoke),
        )
        .route(
            "/api/v1/orgs/{org}/counterparty-notices",
            get(counterparty::list),
        )
        .route(
            "/api/v1/orgs/{org}/counterparty-notices/{id}/send",
            post(counterparty::send),
        )
        .route(
            "/api/v1/orgs/{org}/tasks/{id}/complete-rpa",
            post(counterparty::complete_rpa),
        )
        .route(
            "/api/v1/orgs/{org}/personal-cards",
            get(hr_moves::list_personal_cards).post(hr_moves::save_personal_card),
        )
        .route(
            "/api/v1/orgs/{org}/personal-cards/{id}/scans/{scan_id}",
            get(hr_moves::get_personal_card_scan),
        )
        .route(
            "/api/v1/orgs/{org}/personal-cards/{id}/submit",
            post(hr_moves::submit_personal_card),
        )
        .route(
            "/api/v1/orgs/{org}/personal-cards/{id}/decide",
            post(hr_moves::decide_personal_card),
        )
        .route(
            "/api/v1/orgs/{org}/assignments",
            get(hr_moves::list_assignments),
        )
        .route(
            "/api/v1/orgs/{org}/hr-moves",
            get(hr_moves::list_hr_moves).post(hr_moves::create_hr_move),
        )
        .route(
            "/api/v1/orgs/{org}/hr-moves/{id}/action",
            post(hr_moves::action_hr_move),
        )
        .route(
            "/api/v1/orgs/{org}/leave-requests",
            get(leave::list).post(leave::create),
        )
        .route(
            "/api/v1/orgs/{org}/leave-requests/{id}/decide",
            post(leave::decide),
        )
        .route(
            "/api/v1/orgs/{org}/leave-requests/{id}/scan",
            get(leave::get_scan),
        )
        .route("/internal/peers", get(auth::peers).post(auth::ack))
        .route("/auth/login", get(auth::start))
        .route("/auth/step-up", get(auth::step_up_start))
        .route("/auth/callback", get(auth::finish))
        .route("/api/v1/logout", post(auth::logout))
        .route("/api/v1/me", get(auth::me))
        .route("/api/v1/orgs", get(auth::me))
        .route("/api/v1/network", get(read::network))
        .route(
            "/api/v1/orgs/{org}/{*route}",
            get(read::handle).post(commands::handle),
        )
        .route(
            "/api/v1/orgs/{org}/events",
            get(read::events).on(changes, read::deny_log_change),
        )
        .route(
            "/api/v1/orgs/{org}/events/{id}",
            on(changes, read::deny_log_change),
        )
}

struct User {
    login: String,
    person: String,
    role: String,
    org: String,
    home_org: String,
    legal_dept: Option<String>,
    via_legal_link: bool,
    security_holding: bool,
    all_orgs: bool,
}
impl User {
    fn allow(&self, list: &[&str]) -> Result<()> {
        require(list.contains(&self.role.as_str()), denied())
    }
    fn staff(&self) -> bool {
        !self.via_legal_link
            && matches!(self.role.as_str(), "security" | "hr" | "director" | "audit")
    }
}
async fn user(db: &mut PgConnection, h: &HeaderMap, org: &str, write: bool) -> Result<User> {
    let (login, _) = auth::session(db, h, write).await?;
    // Unified holding-wide Security (IB) department: "all" scope is strictly read-only
    // (commands.rs explicitly handles the safe cross-org alerts/read action).
    if org == "all" {
        let (person, home_org) = sqlx::query_as::<_, (String, String)>(
            "SELECT id, org FROM employed WHERE login=$1 AND role='security' ORDER BY org LIMIT 1",
        )
        .bind(&login)
        .fetch_optional(&mut *db)
        .await?
        .ok_or_else(missing)?;
        return Ok(User {
            login,
            person,
            role: "security".into(),
            org: "all".into(),
            home_org,
            legal_dept: None,
            via_legal_link: false,
            security_holding: true,
            all_orgs: true,
        });
    }
    if let Some((person, role)) = sqlx::query_as::<_, (String, String)>(
        "select id,role from employed where login=$1 and org=$2",
    )
    .bind(&login)
    .bind(org)
    .fetch_optional(&mut *db)
    .await?
    {
        let is_sec = role == "security";
        return Ok(User {
            login,
            person,
            org: org.into(),
            home_org: org.into(),
            legal_dept: None,
            via_legal_link: false,
            security_holding: is_sec,
            all_orgs: false,
            role,
        });
    }
    // Unified holding-wide Security (IB) department can inspect any legal entity
    // in the holding while keeping all role restrictions intact.
    if let Some((person, home_org)) = sqlx::query_as::<_, (String, String)>(
        "SELECT e.id, e.org
         FROM employed e
         WHERE e.login=$1 AND e.role='security'
           AND EXISTS(SELECT FROM org o WHERE o.id=$2)
         ORDER BY e.org LIMIT 1",
    )
    .bind(&login)
    .bind(org)
    .fetch_optional(&mut *db)
    .await?
    {
        return Ok(User {
            login,
            person,
            role: "security".into(),
            org: org.into(),
            home_org,
            legal_dept: None,
            via_legal_link: false,
            security_holding: true,
            all_orgs: false,
        });
    }
    // Cross-entity access is granted ONLY for mandate review via an explicit
    // link between the lawyer's exact department and the client legal entity.
    let (person, home_org, legal_dept) = sqlx::query_as::<_, (String, String, String)>(
        "SELECT e.id, e.org, e.dept
         FROM employed e
         JOIN legal_client_link l
           ON l.enabled AND l.org=$2 AND l.legal_org=e.org AND l.legal_department=e.dept
         WHERE e.login=$1 AND e.role='legal'",
    )
    .bind(&login)
    .bind(org)
    .fetch_optional(&mut *db)
    .await?
    .ok_or_else(missing)?;
    Ok(User {
        login,
        person,
        role: "legal".into(),
        org: org.into(),
        home_org,
        legal_dept: Some(legal_dept),
        via_legal_link: true,
        security_holding: false,
        all_orgs: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn journal_routes_and_the_command_wildcard_coexist() {
        let _ = routes();
    }
}
