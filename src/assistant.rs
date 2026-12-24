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

struct UserContext {
    role: String,
    org_title: String,
    active_scopes: Vec<String>,
    cert_until: Option<NaiveDate>,
    has_manager: bool,
}

fn role_label(role: &str) -> &'static str {
    match role {
        "employee" => "Сотрудник",
        "manager" => "Руководитель отдела",
        "legal" => "Юрист",
        "director" => "Директор",
        "hr" => "Кадры",
        "security" => "Информационная безопасность",
        "it" => "ИТ-поддержка",
        "sysadmin" => "Системный администратор",
        "dba" => "Администратор БД",
        "audit" => "Аудитор",
        "warehouse" => "Кладовщик",
        "accountant" => "Бухгалтер",
        "receiver" => "Приёмщик",
        _ => "Сотрудник",
    }
}

fn is_upd_scenario(text: &str) -> bool {
    let lower = text.to_lowercase();
    if lower.contains("упд") {
        return true;
    }
    lower.contains("подпис")
        && ["документ", "мчд", "полномоч", "право", "могу"]
            .iter()
            .any(|k| lower.contains(k))
}

fn has_upd_scope(scopes: &[String]) -> bool {
    scopes.iter().any(|s| {
        let l = s.to_lowercase();
        l.contains("упд") || l.contains("договор") || l.contains("акт")
    })
}

async fn build_user_context(pool: &PgPool, u: &User) -> Result<UserContext> {
    let mut tx = pool.begin().await?;
    tenant(&mut tx, &u.org).await?;
    let org_title: String = scalar("SELECT title FROM org WHERE id=$1")
        .bind(&u.org)
        .fetch_one(&mut *tx)
        .await?;
    let cert_until: Option<NaiveDate> = scalar("SELECT cert FROM employed WHERE org=$1 AND id=$2")
        .bind(&u.org)
        .bind(&u.person)
        .fetch_optional(&mut *tx)
        .await?
        .flatten();
    let active_scopes: Vec<String> = scalar(
        "SELECT scope FROM power
          WHERE org=$1 AND person=$2 AND status='active' AND until_date>=current_date
          ORDER BY created DESC",
    )
    .bind(&u.org)
    .bind(&u.person)
    .fetch_all(&mut *tx)
    .await?;
    let has_manager: bool =
        scalar("SELECT EXISTS(SELECT FROM employee_supervisor WHERE org=$1 AND person=$2)")
            .bind(&u.org)
            .bind(&u.person)
            .fetch_one(&mut *tx)
            .await?;
    tx.commit().await?;
    Ok(UserContext {
        role: u.role.clone(),
        org_title,
        active_scopes,
        cert_until,
        has_manager,
    })
}

fn format_context_header(ctx: &UserContext) -> String {
    let scopes = if ctx.active_scopes.is_empty() {
        "нет".to_string()
    } else {
        ctx.active_scopes.join("; ")
    };
    let cert = ctx
        .cert_until
        .map(|d| d.format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| "не внесена".to_string());
    let route = if ctx.has_manager {
        "Сотрудник -> Руководитель отдела -> Юрист -> Директор"
    } else {
        "Сотрудник -> Юрист -> Директор"
    };
    format!(
        "Роль: {}. Компания: {}. Действующие МЧД: {}. ЭП до: {}. Маршрут МЧД: {}.",
        role_label(&ctx.role),
        ctx.org_title,
        scopes,
        cert,
        route
    )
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
        "Сначала убедитесь, что кадры внесли действующую дату личной ЭП (УКЭП физлица), затем оформите заявку на МЧД."
    } else if !has_power {
        "Подайте заявку на МЧД с полномочием на подписание УПД в разделе «Заявки на МЧД»."
    } else {
        "У вас есть действующая ЭП и активная МЧД — можно подписывать документы в пределах указанных полномочий."
    };
    json!({
        "scenario": "upd_signing",
        "hasCert": cert_valid,
        "certUntil": ctx.cert_until,
        "hasMatchingPower": has_power,
        "activeScopes": ctx.active_scopes,
        "route": route,
        "nextStep": next_step,
        "linkTab": "mandates",
        "linkLabel": "Перейти к заявке на МЧД"
    })
}

fn upd_fallback_answer(ctx: &UserContext) -> String {
    let today = Utc::now().date_naive();
    let cert_text = match ctx.cert_until {
        Some(d) if d >= today => format!("действует до {d}"),
        Some(d) => format!("истекла {d}"),
        None => "не внесена".to_string(),
    };
    let power_text = if ctx.active_scopes.is_empty() {
        "действующих МЧД нет".to_string()
    } else {
        format!("действующие МЧД: {}", ctx.active_scopes.join(", "))
    };
    let route = if ctx.has_manager {
        "Сотрудник → Руководитель отдела → Юрист → Директор"
    } else {
        "Сотрудник → Юрист → Директор"
    };
    let action = if has_upd_scope(&ctx.active_scopes) && ctx.cert_until.is_some_and(|d| d >= today)
    {
        "У вас уже есть действующая ЭП и подходящая МЧД. Проверьте ограничения полномочий перед подписанием."
    } else {
        "Чтобы подписывать УПД от имени компании, нужны действующая личная УКЭП и активная МЧД на подписание УПД. Оформите заявку в разделе «Заявки на МЧД»."
    };
    format!(
        "Компания: {}. Роль: {}. Личная ЭП: {}. Статус МЧД: {}. Маршрут согласования: {}. {}",
        ctx.org_title,
        role_label(&ctx.role),
        cert_text,
        power_text,
        route,
        action
    )
}

fn sanitize_history(data: &V) -> String {
    let Some(items) = data.get("history").and_then(V::as_array) else {
        return String::new();
    };
    let start = items.len().saturating_sub(6);
    let mut lines = Vec::new();
    for item in &items[start..] {
        let role = match item.get("role").and_then(V::as_str) {
            Some("user") => "Пользователь",
            Some("assistant") => "Н.И.К.А",
            _ => continue,
        };
        let Some(content) = item.get("content").and_then(V::as_str).map(str::trim) else {
            continue;
        };
        if content.is_empty()
            || content.contains(['<', '>'])
            || content.chars().any(char::is_control)
        {
            continue;
        }
        let clipped: String = content.chars().take(300).collect();
        lines.push(format!("{role}: {clipped}"));
    }
    if lines.is_empty() {
        String::new()
    } else {
        format!("Предыдущие сообщения:\n{}\n", lines.join("\n"))
    }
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
        let ctx = build_user_context(&pool, &u).await?;
        let ctx_header = format_context_header(&ctx);
        let history_block = sanitize_history(&data);
        let full_question = if history_block.is_empty() {
            format!("{ctx_header}\nВопрос: {text}")
        } else {
            format!("{ctx_header}\n{history_block}Вопрос: {text}")
        };
        let upd = is_upd_scenario(text);
        let guidance = upd.then(|| build_upd_guidance(&ctx));
        return if let Some((answer, sources)) = infer_rag(&full_question).await {
            let mut reply = json!({
                "topic": "unknown",
                "engine": "Qwen",
                "answer": answer,
                "sources": sources
            });
            if let Some(g) = guidance {
                reply["guidance"] = g;
            }
            Ok(Json(reply))
        } else if let Some(g) = guidance {
            Ok(Json(json!({
                "topic": "unknown",
                "engine": "Н.И.К.А (правила)",
                "answer": upd_fallback_answer(&ctx),
                "sources": [],
                "guidance": g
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

    #[test]
    fn upd_context_and_history_are_safe() {
        assert!(super::is_upd_scenario("Могу ли я подписывать УПД?"));
        assert!(super::is_upd_scenario(
            "Как получить право подписи документов?"
        ));
        assert!(!super::is_upd_scenario("Какая сегодня погода?"));
        let ctx = super::UserContext {
            role: "employee".into(),
            org_title: "ООО «Завод Полярис»".into(),
            active_scopes: vec![],
            cert_until: None,
            has_manager: true,
        };
        let header = super::format_context_header(&ctx);
        assert!(header.contains("Сотрудник -> Руководитель отдела -> Юрист -> Директор"));
        assert!(header.contains("Действующие МЧД: нет"));
        assert!(header.contains("ЭП до: не внесена"));
        let guidance = super::build_upd_guidance(&ctx);
        assert_eq!(guidance["linkTab"], "mandates");
        assert_eq!(guidance["hasMatchingPower"], false);
        let history = serde_json::json!({
            "history": [
                {"role": "user", "content": "m1"},
                {"role": "assistant", "content": "m2"},
                {"role": "user", "content": "m3"},
                {"role": "assistant", "content": "m4"},
                {"role": "user", "content": "<script>bad</script>"},
                {"role": "assistant", "content": "m6"},
                {"role": "user", "content": "m7"},
                {"role": "assistant", "content": "m8"}
            ]
        });
        let h = super::sanitize_history(&history);
        assert!(!h.contains("m1"));
        assert!(!h.contains("m2"));
        assert!(!h.contains("<script>"));
        assert!(h.contains("m8"));
    }
}
