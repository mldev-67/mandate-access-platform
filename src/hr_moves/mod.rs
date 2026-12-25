use super::*;
use crate::commands::{check_idempotency, emit_notice, field, idempotency_key, opt_field};
use axum::http::HeaderValue;
use base64::engine::general_purpose::STANDARD as STD64;
use chrono::Datelike;
use std::collections::BTreeSet;

mod moves;
mod personal_cards;

pub use moves::*;
pub use personal_cards::*;

#[cfg(test)]
mod tests;

fn no_store_json(val: V) -> Response {
    let mut res = Json(val).into_response();
    res.headers_mut()
        .insert("cache-control", HeaderValue::from_static("no-store"));
    res
}

async fn store_idempotency(
    db: &mut PgConnection,
    actor: &str,
    key: &str,
    hash: &str,
    reply: &V,
) -> Result<()> {
    q("INSERT INTO commands(actor,key,hash,reply) VALUES($1,$2,$3,$4)")
        .bind(actor)
        .bind(key)
        .bind(hash)
        .bind(reply)
        .execute(db)
        .await?;
    Ok(())
}

fn history_entry(actor: &str, role: &str, action: &str, note: Option<&str>) -> V {
    let mut obj = json!({
        "at": Utc::now().to_rfc3339(),
        "actor": actor,
        "role": role,
        "action": action,
    });
    if let Some(n) = note
        && !n.trim().is_empty()
    {
        obj["note"] = json!(n.trim());
    }
    obj
}

fn append_history(existing: &V, entry: V) -> V {
    let mut arr = existing.as_array().cloned().unwrap_or_default();
    arr.push(entry);
    V::Array(arr)
}

fn clean_text(s: &str, max_len: usize) -> Result<String> {
    let t = s.trim();
    require(
        !t.is_empty() && t.chars().count() <= max_len && !t.chars().any(char::is_control),
        invalid(),
    )?;
    Ok(t.to_owned())
}
