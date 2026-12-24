use super::*;
use std::time::Duration;

// The model can only select a topic. It never sees the directory, account,
// permissions or session and cannot call portal commands.
const TOPICS: [&str; 5] = ["contract", "journal", "receipt", "approval", "unknown"];

const SYSTEM_PROMPT: &str = "Ты классификатор тем корпоративного портала. \
Ответь СТРОГО одним словом из списка: contract, journal, receipt, approval, unknown. \
contract — подписание/проверка договора или контракта; \
journal — складской журнал или остатки; \
receipt — получение или приёмка товара по накладной; \
approval — согласование заявки на закупку; \
unknown — всё остальное. \
Никаких пояснений, точек и других слов.";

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

fn parse_topic(raw: &str) -> Option<String> {
    let mut text = raw;
    while let Some(start) = text.find("<think>") {
        let end = text[start..].find("</think>")?;
        text = &text[start + end + "</think>".len()..];
    }
    let cleaned = text
        .trim()
        .trim_matches(|c: char| !c.is_ascii_alphabetic())
        .to_ascii_lowercase();
    if TOPICS.contains(&cleaned.as_str()) {
        return Some(cleaned);
    }
    let first_word = text
        .split(|c: char| !c.is_ascii_alphabetic())
        .find(|s| !s.is_empty())
        .map(str::to_ascii_lowercase)?;
    TOPICS.contains(&first_word.as_str()).then_some(first_word)
}

async fn infer(text: &str) -> Option<String> {
    static RUNNING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let _slot = RUNNING.try_acquire().ok()?;
    let url = std::env::var("ASSISTANT_URL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "http://assistant:8080/completion".to_string());
    let model = std::env::var("ASSISTANT_MODEL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let api_key = std::env::var("ASSISTANT_API_KEY")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .ok()?;

    let mut req = client.post(&url);
    if let Some(key) = api_key {
        req = req.bearer_auth(key);
    }

    let prompt = format!(
        "Определи тему запроса.\n\
Подписать договор поставки -> contract\n\
Нужен доступ к журналу -> journal\n\
Получить товар по накладной -> receipt\n\
Согласовать закупку -> approval\n\
Что за погода? -> unknown\n\
Подписание контракта -> contract\n\
Открой складской журнал -> journal\n\
Согласуй заявку на закупку -> approval\n\
Приёмка товара по накладной -> receipt\n\
{text} ->"
    );

    let (body, mode) = if url.ends_with("/api/v1/chat") {
        (
            json!({
                "question": format!(
                    "Ответь строго одним словом из списка contract, journal, receipt, approval, unknown. {text}"
                )
            }),
            "rag_chat",
        )
    } else if url.ends_with("/v1/chat/completions") {
        let mut obj = json!({
            "temperature": 0,
            "max_tokens": 12,
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": text}
            ]
        });
        if let Some(m) = model {
            obj["model"] = json!(m);
        }
        (obj, "openai")
    } else if url.ends_with("/api/chat") {
        let mut obj = json!({
            "stream": false,
            "think": false,
            "options": {"temperature": 0, "num_predict": 24},
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": text}
            ]
        });
        if let Some(m) = model {
            obj["model"] = json!(m);
        }
        (obj, "ollama_chat")
    } else if url.ends_with("/api/generate") {
        let mut obj = json!({
            "prompt": prompt,
            "stream": false,
            "think": false,
            "options": {"temperature": 0, "num_predict": 24}
        });
        if let Some(m) = model {
            obj["model"] = json!(m);
        }
        (obj, "ollama_gen")
    } else {
        (
            json!({
                "prompt": prompt,
                "temperature": 0,
                "n_predict": 8,
                "grammar": r#"root ::= " " ("contract" | "journal" | "receipt" | "approval" | "unknown")"#
            }),
            "llamacpp",
        )
    };

    let payload: V = req
        .json(&body)
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .json()
        .await
        .ok()?;

    let raw = match mode {
        "rag_chat" => payload["answer"].as_str(),
        "openai" => payload["choices"][0]["message"]["content"].as_str(),
        "ollama_chat" => payload["message"]["content"].as_str(),
        "ollama_gen" => payload["response"].as_str(),
        _ => payload["content"].as_str(),
    }?;
    parse_topic(raw)
}

async fn infer_rag(question: &str) -> Option<(String, V)> {
    static RUNNING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let _slot = RUNNING.try_acquire().ok()?;
    let url = std::env::var("ASSISTANT_URL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())?;
    if !url.ends_with("/api/v1/chat") {
        return None;
    }
    let api_key = std::env::var("ASSISTANT_API_KEY")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .ok()?;
    let mut req = client.post(&url);
    if let Some(key) = api_key {
        req = req.bearer_auth(key);
    }
    let payload: V = req
        .json(&json!({ "question": question }))
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .json()
        .await
        .ok()?;
    let answer = payload["answer"].as_str()?.trim().to_string();
    if answer.is_empty() {
        return None;
    }
    let sources = payload.get("sources").cloned().unwrap_or_else(|| json!([]));
    Some((answer, sources))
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
    if data["mode"].as_str() == Some("qa") {
        return if let Some((answer, sources)) = infer_rag(text).await {
            Ok(Json(json!({
                "topic": "unknown",
                "engine": "Qwen",
                "answer": answer,
                "sources": sources
            })))
        } else {
            Err(Error(503, "Ассистент Qwen временно недоступен"))
        };
    }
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

    #[test]
    fn parses_llm_topics_safely() {
        assert_eq!(super::parse_topic(" contract."), Some("contract".into()));
        assert_eq!(super::parse_topic("Journal\n"), Some("journal".into()));
        assert_eq!(super::parse_topic("receipt — окей"), Some("receipt".into()));
        assert_eq!(
            super::parse_topic("<think>hmm contract</think>\napproval"),
            Some("approval".into())
        );
        assert_eq!(
            super::parse_topic("contract [LAW-23-0010]"),
            Some("contract".into())
        );
        assert_eq!(super::parse_topic("hello world"), None);
    }
}
