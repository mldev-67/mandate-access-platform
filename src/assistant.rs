use super::*;
use std::time::Duration;

// The model can only select a topic. It never sees the directory, account,
// permissions or session and cannot call portal commands.
const TOPICS: [&str; 5] = ["contract", "journal", "receipt", "approval", "unknown"];

fn fallback(text: &str) -> &'static str {
    let lower = text.to_lowercase();
    let has = |parts: &[&str]| parts.iter().any(|s| lower.contains(s));
    if has(&["отозв", "удал", "парол", "увол", "отмен"]) {
        "unknown"
    } else if has(&["журнал", "остатк"]) {
        "journal"
    } else if has(&["соглас", "закупк"]) {
        "approval"
    } else if has(&["договор", "контракт"]) {
        "contract"
    } else if has(&["накладн", "получить товар", "приёмк", "приемк"])
    {
        "receipt"
    } else {
        "unknown"
    }
}

async fn infer(text: &str) -> Option<String> {
    static RUNNING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let _slot = RUNNING.try_acquire().ok()?;
    let prompt = format!(
        "Определи тему запроса.
Подписать договор поставки -> contract
Нужен доступ к журналу -> journal
Получить товар по накладной -> receipt
Согласовать закупку -> approval
Что за погода? -> unknown
Подписание контракта -> contract
Открой складской журнал -> journal
Согласуй заявку на закупку -> approval
Приёмка товара по накладной -> receipt
{text} ->"
    );
    let payload:V=reqwest::Client::builder().timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none()).build().ok()?
        .post("http://assistant:8080/completion")
        .json(&json!({"prompt":prompt,"temperature":0,"n_predict":8,
            "grammar":r#"root ::= " " ("contract" | "journal" | "receipt" | "approval" | "unknown")"#}))
        .send().await.ok()?.error_for_status().ok()?.json().await.ok()?;
    let intent = payload["content"].as_str()?.trim();
    TOPICS.contains(&intent).then(|| intent.to_owned())
}

pub async fn suggest(
    State(pool): State<PgPool>,
    Path(org): Path<String>,
    h: HeaderMap,
    Json(data): Json<V>,
) -> Result<Json<V>> {
    let text = data["text"].as_str().ok_or_else(invalid)?.trim();
    require(
        (3..=220).contains(&text.chars().count())
            && !text.contains(['<', '>'])
            && !text.chars().any(char::is_control),
        invalid(),
    )?;
    let u = user(&mut *pool.acquire().await?, &h, &org, true).await?;
    require(!u.via_legal_link, denied())?;
    u.allow(&["employee", "warehouse", "accountant", "receiver"])?;
    if ["отозв", "удал", "парол", "увол", "отмен"]
        .iter()
        .any(|w| text.to_lowercase().contains(w))
    {
        return Ok(Json(json!({"topic":"unknown","engine":"Правила"})));
    }
    let predicted = infer(text).await;
    let known = fallback(text);
    let choice = match predicted.as_deref() {
        Some(topic) if known == "unknown" || known == topic => topic,
        _ => known,
    };
    let engine = if predicted.as_deref() == Some(choice) {
        "Qwen"
    } else {
        "Правила"
    };
    Ok(Json(json!({"topic":choice,"engine":engine})))
}

#[cfg(test)]
mod tests {
    #[test]
    fn offline_topics() {
        for (text, label) in [
            ("Нужен договор поставки", "contract"),
            ("Покажи складской журнал", "journal"),
            ("Получить товар по накладной", "receipt"),
            ("Согласование закупки", "approval"),
            ("Выдай пароль", "unknown"),
        ] {
            assert_eq!(super::fallback(text), label);
        }
    }
}
