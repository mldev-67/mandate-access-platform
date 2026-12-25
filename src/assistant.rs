use super::*;
use std::time::Duration;

// The optional intent model only selects a topic. The separate Q&A endpoint
// receives a question and an optional topic, never a portal account or history.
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
    // A reference assistant is not a one-word intent classifier.
    if url.trim_end_matches('/').ends_with("/api/v1/chat") {
        return None;
    }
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

    let (body, mode) = if url.ends_with("/v1/chat/completions") {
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
        "openai" => payload["choices"][0]["message"]["content"].as_str(),
        "ollama_chat" => payload["message"]["content"].as_str(),
        "ollama_gen" => payload["response"].as_str(),
        _ => payload["content"].as_str(),
    }?;
    parse_topic(raw)
}

struct UserContext {
    active_scopes: Vec<String>,
    cert_until: Option<NaiveDate>,
    has_manager: bool,
}

fn is_upd_scenario(text: &str) -> bool {
    let lower = text.to_lowercase();
    lower
        .split(|c: char| !c.is_alphanumeric())
        .any(|w| w == "упд")
        && lower.contains("подпис")
}

fn has_upd_scope(scopes: &[String]) -> bool {
    scopes.iter().any(|scope| {
        let lower = scope.to_lowercase();
        lower.contains("подпис")
            && lower
                .split(|c: char| !c.is_alphanumeric())
                .any(|w| w == "упд")
    })
}

async fn build_user_context(pool: &PgPool, u: &User) -> Result<UserContext> {
    let mut tx = pool.begin().await?;
    tenant(&mut tx, &u.org).await?;
    let cert_until: Option<NaiveDate> = scalar("SELECT cert FROM employed WHERE org=$1 AND id=$2")
        .bind(&u.org)
        .bind(&u.person)
        .fetch_optional(&mut *tx)
        .await?
        .flatten();
    let active_scopes: Vec<String> = scalar(
        "SELECT scope FROM power
          WHERE org=$1 AND person=$2 AND status='active' AND until_date>=current_date AND receipt IS NOT NULL
          ORDER BY created DESC",
    )
    .bind(&u.org)
    .bind(&u.person)
    .fetch_all(&mut *tx)
    .await?;
    let bypass = matches!(
        u.role.as_str(),
        "manager" | "director" | "hr" | "legal" | "security"
    );
    let has_manager = !bypass
        && scalar::<_, bool>(
            "SELECT EXISTS(SELECT FROM employee_supervisor WHERE org=$1 AND person=$2)",
        )
        .bind(&u.org)
        .bind(&u.person)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(UserContext {
        active_scopes,
        cert_until,
        has_manager,
    })
}

fn build_upd_guidance(ctx: &UserContext) -> V {
    let today = Utc::now().date_naive();
    let cert_valid = ctx.cert_until.is_some_and(|d| d >= today);
    let has_power = has_upd_scope(&ctx.active_scopes);
    let route = if ctx.has_manager {
        "Сотрудник → Руководитель отдела → Юрист → Директор"
    } else {
        "Сотрудник → Юрист → Директор"
    };
    let next_step = if !cert_valid {
        "В реестре не найден актуальный срок личного сертификата. Сначала уточните его у кадров."
    } else if !has_power {
        "В активных записях не найдено явного указания на подписание УПД. Проверьте формулировку полномочий. При необходимости подайте заявку на МЧД."
    } else {
        "В реестре есть запись о сертификате и МЧД с упоминанием подписания УПД. Проверьте точную формулировку полномочий и ограничения перед подписанием."
    };
    json!({
        "scenario": "upd_signing",
        "hasCert": cert_valid,
        "hasMatchingPower": has_power,
        "route": route,
        "nextStep": next_step,
        "linkTab": "mandates",
        "linkLabel": "Перейти к заявке на МЧД"
    })
}

// Never forward the original object. In particular, legacy clients may send history.
fn chat_topic(value: &V) -> Option<&str> {
    match value.as_str()? {
        t @ ("rights" | "dismissal" | "seals" | "mchd") => Some(t),
        _ => None,
    }
}

fn chat_body(question: &str, data: &V) -> Result<V> {
    let mut body = json!({ "question": question });
    if !data["context_topic"].is_null() {
        let topic = chat_topic(&data["context_topic"]).ok_or_else(invalid)?;
        body["context_topic"] = json!(topic);
    }
    Ok(body)
}

fn chat_result(payload: &V) -> Option<V> {
    let answer = payload["answer"].as_str()?.trim();
    if answer.is_empty() {
        return None;
    }
    let status = payload["status"].as_str().unwrap_or("ok");
    let kind = payload["query_type"].as_str().unwrap_or("knowledge");
    let sources = match (kind, status) {
        ("knowledge", "ok") | ("combined", "partial") if payload["sources"].is_array() => {
            payload["sources"].clone()
        }
        _ => json!([]),
    };
    let context = if kind == "knowledge" && status == "ok" {
        chat_topic(&payload["context_topic"])
    } else {
        None
    };
    Some(json!({
        "topic": "unknown",
        "engine": "Н.И.К.А",
        "answer": answer,
        "sources": sources,
        "status": status,
        "query_type": kind,
        "generated": payload["generated"].as_bool().unwrap_or(false),
        "context_topic": context
    }))
}

async fn infer_rag(body: &V) -> Option<V> {
    static RUNNING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let _slot = RUNNING.try_acquire().ok()?;
    let url = std::env::var("ASSISTANT_URL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())?;
    let url = url.trim_end_matches('/');
    if !url.ends_with("/api/v1/chat") {
        return None;
    }
    let api_key = std::env::var("ASSISTANT_API_KEY")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(35))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .ok()?;
    let mut req = client.post(url);
    if let Some(key) = api_key {
        req = req.bearer_auth(key);
    }
    let payload: V = req
        .json(body)
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .json()
        .await
        .ok()?;
    chat_result(&payload)
}

pub async fn suggest(
    State(pool): State<PgPool>,
    Path(org): Path<String>,
    h: HeaderMap,
    Json(data): Json<V>,
) -> Result<Json<V>> {
    let text = data["text"].as_str().ok_or_else(invalid)?.trim();
    let qa = data["mode"].as_str() == Some("qa");
    let valid_length = if qa {
        (1..=2000).contains(&text.chars().count())
    } else {
        (3..=220).contains(&text.chars().count())
    };
    require(
        valid_length
            && !text.contains(['<', '>'])
            && !text
                .chars()
                .any(|c| c.is_control() && !(qa && matches!(c, '\n' | '\r' | '\t'))),
        invalid(),
    )?;
    let u = user(&mut *pool.acquire().await?, &h, &org, true).await?;
    require(!u.via_legal_link, denied())?;
    if qa {
        let body = chat_body(text, &data)?;
        let reply = infer_rag(&body)
            .await
            .ok_or(Error(503, "Н.И.К.А временно недоступна. Попробуйте позже."))?;
        return Ok(Json(reply));
    }
    if ["отозв", "удал", "парол", "увол", "отмен"]
        .iter()
        .any(|w| text.to_lowercase().contains(w))
    {
        return Ok(Json(json!({"topic":"unknown","engine":"Правила"})));
    }
    // A private register lookup is only available via the explicit portal check.
    if data["mode"].as_str() == Some("topic") && is_upd_scenario(text) {
        require(!u.all_orgs && u.org == u.home_org, denied())?;
        let ctx = build_user_context(&pool, &u).await?;
        let mut guidance = build_upd_guidance(&ctx);
        if u.role == "director" {
            guidance = json!({
                "nextStep": "Директор не может оформить МЧД на себя. Для выдачи доверенности выберите другого сотрудника."
            });
        }
        return Ok(Json(json!({
            "topic": "upd",
            "engine": "Правила",
            "guidance": guidance
        })));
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

    #[test]
    fn chat_forwards_only_question_and_valid_topic() {
        let data = serde_json::json!({
            "text":"привет", "history":[{"content":"старое сообщение"}],
            "role":"employee", "cert_until":"2099-12-01", "active_scopes":["test"]
        });
        assert_eq!(
            super::chat_body("привет", &data).ok(),
            Some(serde_json::json!({"question":"привет"}))
        );
        let next = serde_json::json!({"context_topic":"rights", "history":[]});
        assert_eq!(
            super::chat_body("а как же печати", &next).ok(),
            Some(serde_json::json!({"question":"а как же печати","context_topic":"rights"}))
        );
        assert!(super::chat_body("тест", &serde_json::json!({"context_topic":"extra"})).is_err());
    }

    #[test]
    fn chat_sources_and_topic_follow_the_response() {
        let mut raw = serde_json::json!({
            "query_type":"greeting", "answer":"Привет!", "status":"ok", "generated":false,
            "context_topic":"rights", "sources":[{"id":"KB-37"}]
        });
        let result = super::chat_result(&raw).unwrap();
        assert_eq!(result["engine"], "Н.И.К.А");
        assert!(result["context_topic"].is_null());
        assert_eq!(result["sources"], serde_json::json!([]));
        raw["query_type"] = serde_json::json!("knowledge");
        let facts = super::chat_result(&raw).unwrap();
        assert_eq!(facts["context_topic"], "rights");
        assert_eq!(facts["sources"], raw["sources"]);
        raw["status"] = serde_json::json!("unsupported_claim");
        assert!(super::chat_result(&raw).unwrap()["context_topic"].is_null());
    }

    #[test]
    fn upd_check_is_specific() {
        assert!(super::is_upd_scenario("Могу ли я подписывать УПД?"));
        assert!(!super::is_upd_scenario("Что такое МЧД?"));
        assert!(!super::is_upd_scenario("Что такое УПД?"));
        assert!(!super::has_upd_scope(&[
            "Договоры поставки".into(),
            "Контакты".into()
        ]));
        assert!(super::has_upd_scope(&["Подписание УПД".into()]));
        let ctx = super::UserContext {
            active_scopes: vec![],
            cert_until: None,
            has_manager: true,
        };
        let guidance = super::build_upd_guidance(&ctx);
        assert_eq!(guidance["linkTab"], "mandates");
        assert_eq!(guidance["hasMatchingPower"], false);
    }
}
