use super::*;
use crate::commands::{emit_notice, field, opt_field};
use axum::http::HeaderValue;
use base64::engine::general_purpose::STANDARD as STD64;
use chrono::Datelike;
use std::collections::BTreeSet;

const MAX_SCAN_BYTES: usize = 2 * 1024 * 1024;
const PERSONAL_CARD_BLOCKS: [&str; 3] = ["passport", "snils", "inn"];

fn no_store_json(val: V) -> Response {
    let mut res = Json(val).into_response();
    res.headers_mut()
        .insert("cache-control", HeaderValue::from_static("no-store"));
    res
}

fn idempotency_key(h: &HeaderMap) -> Result<&str> {
    let key = header(h, "idempotency-key");
    require(!key.is_empty() && key.len() < 120, invalid())?;
    Ok(key)
}

async fn check_idempotency(
    db: &mut PgConnection,
    actor: &str,
    key: &str,
    hash: &str,
) -> Result<Option<V>> {
    if let Some((old, reply)) = sqlx::query_as::<_, (String, V)>(
        "SELECT hash, reply FROM commands WHERE actor=$1 AND key=$2",
    )
    .bind(actor)
    .bind(key)
    .fetch_optional(db)
    .await?
    {
        require(
            old == hash,
            Error(409, "Этот ключ использован для другой команды"),
        )?;
        return Ok(Some(reply));
    }
    Ok(None)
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

fn can_access_personal_cards(u: &User) -> bool {
    !u.via_legal_link
        && !u.all_orgs
        && u.home_org == u.org
        && u.role != "legal"
        && matches!(
            u.role.as_str(),
            "employee"
                | "manager"
                | "hr"
                | "director"
                | "it"
                | "sysadmin"
                | "dba"
                | "warehouse"
                | "security"
                | "audit"
        )
}

fn is_org_hr(u: &User) -> bool {
    !u.via_legal_link && !u.all_orgs && u.home_org == u.org && u.role == "hr"
}

fn is_org_employee(u: &User) -> bool {
    !u.via_legal_link && !u.all_orgs && u.home_org == u.org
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

fn digits_only(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_digit()).collect()
}

fn clean_text(s: &str, max_len: usize) -> Result<String> {
    let t = s.trim();
    require(
        !t.is_empty() && t.chars().count() <= max_len && !t.chars().any(char::is_control),
        invalid(),
    )?;
    Ok(t.to_owned())
}

fn sanitize_download_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .take(80)
        .collect();
    if cleaned.is_empty() || cleaned.starts_with('.') {
        "scan.bin".into()
    } else {
        cleaned
    }
}

fn safe_file_name(raw: &str) -> Result<String> {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or(raw).trim();
    require(
        !base.is_empty()
            && base.chars().count() <= 160
            && !base.chars().any(char::is_control)
            && !base.starts_with('.'),
        Error(422, "Некорректное имя файла скана"),
    )?;
    Ok(base.to_owned())
}

fn verify_magic(mime: &str, bytes: &[u8]) -> bool {
    match mime {
        "application/pdf" => bytes.starts_with(b"%PDF-"),
        "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg" => {
            bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF
        }
        _ => false,
    }
}

#[derive(Debug)]
struct ParsedScan {
    block: String,
    file_name: String,
    mime: String,
    content: Vec<u8>,
}

fn parse_scans_payload(v: &V) -> Result<Vec<ParsedScan>> {
    let Some(raw) = v.get("scans") else {
        return Ok(vec![]);
    };
    if raw.is_null() {
        return Ok(vec![]);
    }
    let arr = raw
        .as_array()
        .ok_or(Error(422, "Список сканов должен быть массивом"))?;
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let block = item["block"]
            .as_str()
            .map(str::trim)
            .ok_or(Error(422, "Укажите блок для каждого скана"))?;
        require(
            PERSONAL_CARD_BLOCKS.contains(&block),
            Error(422, "Недопустимый блок для скана"),
        )?;
        let file_name = safe_file_name(
            item["fileName"]
                .as_str()
                .ok_or(Error(422, "Укажите имя файла скана"))?,
        )?;
        let mime = item["mime"]
            .as_str()
            .map(|s| s.trim().to_ascii_lowercase())
            .ok_or(Error(422, "Укажите тип файла скана"))?;
        require(
            matches!(
                mime.as_str(),
                "application/pdf" | "image/png" | "image/jpeg"
            ),
            Error(422, "Допустимы только PDF, PNG или JPEG"),
        )?;
        let b64_raw = item["contentBase64"]
            .as_str()
            .or_else(|| item["contentB64"].as_str())
            .or_else(|| item["dataUrl"].as_str())
            .ok_or(Error(422, "Файл скана не передан"))?
            .trim();
        let b64_body = b64_raw
            .split_once(";base64,")
            .map(|(_, rest)| rest)
            .unwrap_or(b64_raw)
            .trim();
        let content = STD64
            .decode(b64_body)
            .map_err(|_| Error(422, "Некорректная кодировка файла скана"))?;
        require(
            !content.is_empty() && content.len() <= MAX_SCAN_BYTES,
            Error(422, "Размер скана должен быть от 1 байта до 2 МБ"),
        )?;
        require(
            verify_magic(&mime, &content),
            Error(422, "Содержимое файла не соответствует заявленному типу"),
        )?;
        out.push(ParsedScan {
            block: block.to_owned(),
            file_name,
            mime,
            content,
        });
    }
    Ok(out)
}

fn non_empty_str_field(obj: &V, key: &str) -> Option<String> {
    obj.get(key)
        .and_then(V::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

fn has_filled_block(blocks: &V, block: &str) -> bool {
    let Some(val) = blocks.get(block) else {
        return false;
    };
    match block {
        "passport" => val.as_object().is_some_and(|o| {
            o.values()
                .any(|x| x.as_str().is_some_and(|s| !s.trim().is_empty()))
        }),
        "snils" | "inn" => {
            if let Some(s) = val.as_str() {
                !s.trim().is_empty()
            } else {
                val.as_object()
                    .and_then(|o| o.get("number"))
                    .and_then(V::as_str)
                    .is_some_and(|s| !s.trim().is_empty())
            }
        }
        _ => false,
    }
}

fn normalize_blocks(raw: &V, strict: bool) -> Result<(V, BTreeSet<String>)> {
    let obj = raw
        .as_object()
        .ok_or(Error(422, "Блоки личной карточки должны быть объектом"))?;
    let mut normalized = serde_json::Map::new();
    let mut filled = BTreeSet::new();

    for key in obj.keys() {
        require(
            PERSONAL_CARD_BLOCKS.contains(&key.as_str()),
            Error(422, "Недопустимый блок личной карточки"),
        )?;
    }

    if has_filled_block(raw, "passport") {
        let p = &raw["passport"];
        let series_raw = non_empty_str_field(p, "series").unwrap_or_default();
        let number_raw = non_empty_str_field(p, "number").unwrap_or_default();
        let issued_date_raw = non_empty_str_field(p, "issuedDate")
            .or_else(|| non_empty_str_field(p, "issueDate"))
            .unwrap_or_default();
        let issued_by_raw = non_empty_str_field(p, "issuedBy").unwrap_or_default();
        let dept_code_raw = non_empty_str_field(p, "departmentCode")
            .or_else(|| non_empty_str_field(p, "deptCode"))
            .or_else(|| non_empty_str_field(p, "unitCode"))
            .unwrap_or_default();

        if strict {
            let series = digits_only(&series_raw);
            require(
                series.len() == 4
                    && series_raw
                        .chars()
                        .all(|c| c.is_ascii_digit() || c.is_whitespace()),
                Error(422, "Серия паспорта должна содержать ровно 4 цифры"),
            )?;
            let number = digits_only(&number_raw);
            require(
                number.len() == 6
                    && number_raw
                        .chars()
                        .all(|c| c.is_ascii_digit() || c.is_whitespace()),
                Error(422, "Номер паспорта должен содержать ровно 6 цифр"),
            )?;
            let issued_date = issued_date_raw
                .parse::<NaiveDate>()
                .map_err(|_| Error(422, "Укажите дату выдачи паспорта в формате ГГГГ-ММ-ДД"))?;
            require(
                (1991..=2100).contains(&issued_date.year()),
                Error(422, "Год выдачи паспорта должен быть в диапазоне 1991–2100"),
            )?;
            let issued_by = clean_text(&issued_by_raw, 300)
                .map_err(|_| Error(422, "Укажите, кем выдан паспорт"))?;
            let mut p_out = json!({
                "series": series,
                "number": number,
                "issuedDate": issued_date.to_string(),
                "issuedBy": issued_by,
            });
            if !dept_code_raw.is_empty() {
                let code = digits_only(&dept_code_raw);
                require(
                    code.len() == 6
                        && dept_code_raw
                            .chars()
                            .all(|c| c.is_ascii_digit() || c == '-' || c.is_whitespace()),
                    Error(422, "Код подразделения должен содержать 6 цифр"),
                )?;
                p_out["departmentCode"] = json!(code);
            }
            normalized.insert("passport".into(), p_out);
        } else {
            let mut p_out = serde_json::Map::new();
            if !series_raw.is_empty() {
                p_out.insert("series".into(), json!(series_raw));
            }
            if !number_raw.is_empty() {
                p_out.insert("number".into(), json!(number_raw));
            }
            if !issued_date_raw.is_empty() {
                p_out.insert("issuedDate".into(), json!(issued_date_raw));
            }
            if !issued_by_raw.is_empty() {
                p_out.insert("issuedBy".into(), json!(issued_by_raw));
            }
            if !dept_code_raw.is_empty() {
                p_out.insert("departmentCode".into(), json!(dept_code_raw));
            }
            normalized.insert("passport".into(), V::Object(p_out));
        }
        filled.insert("passport".into());
    }

    if has_filled_block(raw, "snils") {
        let s_raw = raw["snils"]
            .as_str()
            .map(str::trim)
            .map(str::to_owned)
            .or_else(|| non_empty_str_field(&raw["snils"], "number"))
            .unwrap_or_default();
        if strict {
            require(
                s_raw
                    .chars()
                    .all(|c| c.is_ascii_digit() || matches!(c, ' ' | '-')),
                Error(422, "СНИЛС должен содержать только 11 цифр"),
            )?;
            let digits = digits_only(&s_raw);
            require(
                digits.len() == 11,
                Error(422, "СНИЛС должен содержать ровно 11 цифр"),
            )?;
            normalized.insert("snils".into(), json!({ "number": digits }));
        } else {
            normalized.insert("snils".into(), json!({ "number": s_raw }));
        }
        filled.insert("snils".into());
    }

    if has_filled_block(raw, "inn") {
        let i_raw = raw["inn"]
            .as_str()
            .map(str::trim)
            .map(str::to_owned)
            .or_else(|| non_empty_str_field(&raw["inn"], "number"))
            .unwrap_or_default();
        if strict {
            require(
                i_raw
                    .chars()
                    .all(|c| c.is_ascii_digit() || c.is_whitespace()),
                Error(422, "ИНН физлица должен содержать только 12 цифр"),
            )?;
            let digits = digits_only(&i_raw);
            require(
                digits.len() == 12,
                Error(422, "ИНН физлица должен содержать ровно 12 цифр"),
            )?;
            normalized.insert("inn".into(), json!({ "number": digits }));
        } else {
            normalized.insert("inn".into(), json!({ "number": i_raw }));
        }
        filled.insert("inn".into());
    }

    if strict {
        require(
            !filled.is_empty(),
            Error(422, "Заполните хотя бы один блок: паспорт, СНИЛС или ИНН"),
        )?;
    }
    Ok((V::Object(normalized), filled))
}

fn verify_block_scans(
    filled_blocks: &BTreeSet<String>,
    existing_blocks: &BTreeSet<String>,
    new_blocks: &BTreeSet<String>,
    rejected_blocks: &BTreeSet<String>,
) -> Result<()> {
    require(
        !filled_blocks.is_empty(),
        Error(422, "Заполните хотя бы один блок: паспорт, СНИЛС или ИНН"),
    )?;
    for block in filled_blocks {
        let has_any = existing_blocks.contains(block) || new_blocks.contains(block);
        if !has_any {
            let msg = match block.as_str() {
                "passport" => "Прикрепите скан паспорта (PDF, PNG или JPEG до 2 МБ)",
                "snils" => "Прикрепите отдельный скан СНИЛС (скан паспорта не засчитывается)",
                "inn" => "Прикрепите отдельный скан ИНН (скан паспорта не засчитывается)",
                _ => "Прикрепите скан документа",
            };
            return Err(Error(422, msg));
        }
        if rejected_blocks.contains(block) && !new_blocks.contains(block) {
            let msg = match block.as_str() {
                "passport" => "Для исправленного блока «Паспорт» загрузите новый скан",
                "snils" => "Для исправленного блока «СНИЛС» загрузите новый скан",
                "inn" => "Для исправленного блока «ИНН» загрузите новый скан",
                _ => "Для отклонённого блока загрузите новый скан",
            };
            return Err(Error(422, msg));
        }
    }
    Ok(())
}

fn merge_blocks(base: &V, patch: &V) -> V {
    let mut out = base.as_object().cloned().unwrap_or_default();
    if let Some(p) = patch.as_object() {
        for (k, val) in p {
            out.insert(k.clone(), val.clone());
        }
    }
    V::Object(out)
}

fn rejected_block_keys(rejected: &V) -> BTreeSet<String> {
    rejected
        .as_object()
        .map(|o| o.keys().cloned().collect())
        .unwrap_or_default()
}

fn validate_rejected_blocks(raw: &V) -> Result<V> {
    let obj = raw.as_object().ok_or(Error(
        422,
        "Укажите замечания по каждому отклонённому блоку",
    ))?;
    require(
        !obj.is_empty(),
        Error(422, "Укажите хотя бы один отклонённый блок"),
    )?;
    let mut out = serde_json::Map::new();
    for (k, val) in obj {
        require(
            PERSONAL_CARD_BLOCKS.contains(&k.as_str()),
            Error(422, "Недопустимый блок в rejectedBlocks"),
        )?;
        let reason = clean_text(
            val["reason"]
                .as_str()
                .ok_or(Error(422, "Укажите причину отклонения блока"))?,
            500,
        )?;
        let hint = clean_text(
            val["resubmitHint"].as_str().ok_or(Error(
                422,
                "Укажите, что нужно исправить при повторной подаче",
            ))?,
            500,
        )?;
        out.insert(
            k.clone(),
            json!({
                "reason": reason,
                "resubmitHint": hint,
            }),
        );
    }
    Ok(V::Object(out))
}

fn next_req_number() -> String {
    let year = Utc::now().year();
    let short = Uuid::new_v4().to_string();
    format!("ПК-{year}-{}", short[..8].to_ascii_uppercase())
}

async fn insert_scans(
    db: &mut PgConnection,
    org: &str,
    request_id: &str,
    version: i32,
    uploaded_by: &str,
    scans: &[ParsedScan],
) -> Result<()> {
    for scan in scans {
        q(
            "INSERT INTO personal_card_scan(
                id, org, request_id, version, block, file_name, mime, size_bytes, content, uploaded_by
             ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
        )
        .bind(uid())
        .bind(org)
        .bind(request_id)
        .bind(version)
        .bind(&scan.block)
        .bind(&scan.file_name)
        .bind(&scan.mime)
        .bind(i32::try_from(scan.content.len()).map_err(|_| invalid())?)
        .bind(&scan.content)
        .bind(uploaded_by)
        .execute(&mut *db)
        .await?;
    }
    Ok(())
}

// ============================================================================
// Personal Card HTTP handlers
// ============================================================================

pub async fn list_personal_cards(
    State(pool): State<PgPool>,
    Path(org): Path<String>,
    h: HeaderMap,
) -> Result<Response> {
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, false).await?;
    if !can_access_personal_cards(&u) {
        let audit_org = if u.all_orgs { &u.home_org } else { &org };
        audit(
            &mut tx,
            audit_org,
            &u.login,
            "Отказ в доступе",
            "Личная карточка (ПДн)",
        )
        .await?;
        tx.commit().await?;
        return Err(denied());
    }
    tenant(&mut tx, &org).await?;
    let hr = is_org_hr(&u);
    let items = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id', r.id,
            'orgId', r.org,
            'person', r.person,
            'personName', (SELECT e.name FROM employee e WHERE e.org=r.org AND e.id=r.person),
            'applicantLogin', r.applicant_login,
            'reqNumber', r.req_number,
            'version', r.version,
            'status', r.status,
            'blocks', r.blocks,
            'rejectedBlocks', r.rejected_blocks,
            'hrComment', r.hr_comment,
            'reviewedBy', r.reviewed_by,
            'reviewedAt', r.reviewed_at,
            'submittedAt', r.submitted_at,
            'history', r.history,
            'createdAt', r.created_at,
            'updatedAt', r.updated_at,
            'scans', coalesce((
                SELECT jsonb_agg(jsonb_build_object(
                    'id', s.id,
                    'block', s.block,
                    'fileName', s.file_name,
                    'mime', s.mime,
                    'sizeBytes', s.size_bytes,
                    'version', s.version,
                    'createdAt', s.created_at
                ) ORDER BY s.version DESC, s.created_at DESC)
                FROM personal_card_scan s
                WHERE s.org=r.org AND s.request_id=r.id
            ), '[]'::jsonb)
         )
         FROM personal_card_request r
         WHERE r.org=$1 AND ($2 OR r.applicant_login=$3)
         ORDER BY
            CASE r.status WHEN 'submitted' THEN 0 WHEN 'rejected' THEN 1 WHEN 'draft' THEN 2 ELSE 3 END,
            r.updated_at DESC",
    )
    .bind(&org)
    .bind(hr)
    .bind(&u.login)
    .fetch_all(&mut *tx)
    .await?;

    let my_verified: Option<V> = scalar(
        "SELECT jsonb_build_object(
            'passport', e.passport_data,
            'snils', e.snils,
            'inn', e.inn,
            'verifiedAt', e.pd_verified_at,
            'verifiedBy', e.pd_verified_by
         )
         FROM employee e
         WHERE e.org=$1 AND e.id=$2",
    )
    .bind(&org)
    .bind(&u.person)
    .fetch_optional(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(no_store_json(json!({
        "items": items,
        "myVerified": my_verified,
        "canReview": hr
    })))
}

pub async fn get_personal_card_scan(
    State(pool): State<PgPool>,
    Path((org, id, scan_id)): Path<(String, String, String)>,
    h: HeaderMap,
) -> Result<Response> {
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, false).await?;
    if !can_access_personal_cards(&u) {
        tx.commit().await?;
        return Err(missing());
    }
    tenant(&mut tx, &org).await?;
    let hr = is_org_hr(&u);
    let row = q(
        "SELECT s.file_name, s.mime, s.content, r.applicant_login, r.req_number
         FROM personal_card_scan s
         JOIN personal_card_request r ON r.org=s.org AND r.id=s.request_id
         WHERE s.org=$1 AND s.request_id=$2 AND s.id=$3
           AND ($4 OR r.applicant_login=$5)",
    )
    .bind(&org)
    .bind(&id)
    .bind(&scan_id)
    .bind(hr)
    .bind(&u.login)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(missing)?;

    let file_name: String = row.get("file_name");
    let mime: String = row.get("mime");
    let content: Vec<u8> = row.get("content");
    let req_number: String = row.get("req_number");
    audit(
        &mut tx,
        &org,
        &u.login,
        "Скачивание скана личной карточки",
        &req_number,
    )
    .await?;
    tx.commit().await?;

    let disp = format!(
        "attachment; filename=\"{}\"",
        sanitize_download_name(&file_name)
    );
    Ok((
        [
            ("content-type", mime),
            ("content-disposition", disp),
            ("cache-control", "no-store".into()),
            ("x-content-type-options", "nosniff".into()),
            (
                "content-security-policy",
                "sandbox; default-src 'none'".into(),
            ),
        ],
        content,
    )
        .into_response())
}

pub async fn save_personal_card(
    State(pool): State<PgPool>,
    Path(org): Path<String>,
    h: HeaderMap,
    Json(body): Json<V>,
) -> Result<Response> {
    let key = idempotency_key(&h)?;
    let hash = digest(&format!("personal-card/save/{org}/{body}"));
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, true).await?;
    if !can_access_personal_cards(&u) {
        let audit_org = if u.all_orgs { &u.home_org } else { &org };
        audit(
            &mut tx,
            audit_org,
            &u.login,
            "Отказ в доступе",
            "Личная карточка (ПДн)",
        )
        .await?;
        tx.commit().await?;
        return Err(denied());
    }
    q("SELECT id FROM org WHERE id=$1 FOR UPDATE")
        .bind(&org)
        .fetch_one(&mut *tx)
        .await?;
    tenant(&mut tx, &org).await?;
    if let Some(cached) = check_idempotency(&mut tx, &u.login, key, &hash).await? {
        tx.commit().await?;
        return Ok(no_store_json(cached));
    }

    let submit = body["submit"].as_bool().unwrap_or(false);
    let scans = parse_scans_payload(&body)?;
    let new_scan_blocks: BTreeSet<String> = scans.iter().map(|s| s.block.clone()).collect();
    let existing_id = opt_field(&body, "id")?;

    let (req_id, req_number, version, status) = if let Some(id) = existing_id {
        let expected_version = body["version"]
            .as_i64()
            .and_then(|n| i32::try_from(n).ok())
            .filter(|n| *n > 0)
            .ok_or(Error(422, "Укажите текущую версию заявки"))?;
        let row = q(
            "SELECT id, applicant_login, req_number, version, status, blocks, rejected_blocks, reviewed_at, history
             FROM personal_card_request
             WHERE org=$1 AND id=$2
             FOR UPDATE",
        )
        .bind(&org)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(missing)?;
        let owner_login: String = row.get("applicant_login");
        require(owner_login == u.login, missing())?;
        let cur_version: i32 = row.get("version");
        let cur_status: String = row.get("status");
        let req_number: String = row.get("req_number");
        let cur_blocks: V = row.get("blocks");
        let cur_rejected: V = row.get("rejected_blocks");
        let reviewed_at: Option<chrono::DateTime<Utc>> = row.get("reviewed_at");
        let cur_history: V = row.get("history");
        require(
            cur_version == expected_version,
            Error(409, "Заявка уже изменена. Обновите страницу и повторите"),
        )?;
        require(
            matches!(cur_status.as_str(), "draft" | "rejected"),
            Error(
                409,
                "Редактирование доступно только для черновика или отклонённой заявки",
            ),
        )?;

        let merged_raw = if let Some(patch) = body.get("blocks") {
            merge_blocks(&cur_blocks, patch)
        } else {
            cur_blocks
        };
        let (blocks, filled_blocks) = normalize_blocks(&merged_raw, submit)?;
        let existing_scan_blocks: BTreeSet<String> = scalar::<_, String>(
            "SELECT DISTINCT block FROM personal_card_scan WHERE org=$1 AND request_id=$2",
        )
        .bind(&org)
        .bind(id)
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .collect();
        let rejected_keys = rejected_block_keys(&cur_rejected);
        if submit {
            let mut effective_new = new_scan_blocks.clone();
            if cur_status == "rejected"
                && let Some(ts) = reviewed_at
            {
                let uploaded_after: Vec<String> = scalar(
                    "SELECT DISTINCT block FROM personal_card_scan
                     WHERE org=$1 AND request_id=$2 AND created_at > $3",
                )
                .bind(&org)
                .bind(id)
                .bind(ts)
                .fetch_all(&mut *tx)
                .await?;
                effective_new.extend(uploaded_after);
            }
            verify_block_scans(
                &filled_blocks,
                &existing_scan_blocks,
                &effective_new,
                &rejected_keys,
            )?;
        }
        let next_version = if cur_status == "rejected" && submit {
            cur_version + 1
        } else {
            cur_version
        };
        let next_status = if submit {
            "submitted"
        } else {
            cur_status.as_str()
        };
        let hist_action = if cur_status == "rejected" && submit {
            "Повторная отправка после замечаний"
        } else if submit {
            "Отправлено в кадры"
        } else {
            "Сохранение черновика"
        };
        let history = append_history(
            &cur_history,
            history_entry(&u.login, &u.role, hist_action, None),
        );
        let next_rejected = if submit { json!({}) } else { cur_rejected };

        insert_scans(&mut tx, &org, id, next_version, &u.login, &scans).await?;
        q("UPDATE personal_card_request
             SET version=$3, status=$4, blocks=$5, rejected_blocks=$6, history=$7,
                 submitted_at=CASE WHEN $8 THEN now() ELSE submitted_at END,
                 updated_at=now()
             WHERE org=$1 AND id=$2")
        .bind(&org)
        .bind(id)
        .bind(next_version)
        .bind(next_status)
        .bind(&blocks)
        .bind(&next_rejected)
        .bind(&history)
        .bind(submit)
        .execute(&mut *tx)
        .await?;
        (
            id.to_owned(),
            req_number,
            next_version,
            next_status.to_owned(),
        )
    } else {
        let raw_blocks = body.get("blocks").cloned().unwrap_or_else(|| json!({}));
        let (blocks, filled_blocks) = normalize_blocks(&raw_blocks, submit)?;
        if submit {
            let empty = BTreeSet::new();
            verify_block_scans(&filled_blocks, &empty, &new_scan_blocks, &empty)?;
        }
        let id = uid();
        let req_number = next_req_number();
        let next_status = if submit { "submitted" } else { "draft" };
        let hist_action = if submit {
            "Создание и отправка в кадры"
        } else {
            "Создание черновика"
        };
        let history = json!([history_entry(&u.login, &u.role, hist_action, None)]);
        q("INSERT INTO personal_card_request(
                id, org, person, applicant_login, req_number, version, status,
                blocks, rejected_blocks, submitted_at, history
             ) VALUES($1,$2,$3,$4,$5,1,$6,$7,'{}'::jsonb,CASE WHEN $8 THEN now() END,$9)")
        .bind(&id)
        .bind(&org)
        .bind(&u.person)
        .bind(&u.login)
        .bind(&req_number)
        .bind(next_status)
        .bind(&blocks)
        .bind(submit)
        .bind(&history)
        .execute(&mut *tx)
        .await?;
        insert_scans(&mut tx, &org, &id, 1, &u.login, &scans).await?;
        (id, req_number, 1, next_status.to_owned())
    };

    if submit {
        let notice_body = format!("Поступила заявка № {req_number} на проверку личной карточки");
        emit_notice(
            &mut tx,
            &org,
            None,
            Some("hr"),
            "Заявка на заполнение личной карточки",
            &notice_body,
            "personal_card",
            Some("hrdocs"),
            Some(&req_id),
        )
        .await?;
        audit(
            &mut tx,
            &org,
            &u.login,
            "Отправка личной карточки",
            &req_number,
        )
        .await?;
    } else {
        audit(
            &mut tx,
            &org,
            &u.login,
            "Сохранение черновика личной карточки",
            &req_number,
        )
        .await?;
    }

    let reply = json!({
        "id": req_id,
        "reqNumber": req_number,
        "version": version,
        "status": status
    });
    store_idempotency(&mut tx, &u.login, key, &hash, &reply).await?;
    tx.commit().await?;
    Ok(no_store_json(reply))
}

pub async fn submit_personal_card(
    State(pool): State<PgPool>,
    Path((org, id)): Path<(String, String)>,
    h: HeaderMap,
    Json(body): Json<V>,
) -> Result<Response> {
    let key = idempotency_key(&h)?;
    let hash = digest(&format!("personal-card/submit/{org}/{id}/{body}"));
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, true).await?;
    if !can_access_personal_cards(&u) {
        tx.commit().await?;
        return Err(denied());
    }
    q("SELECT id FROM org WHERE id=$1 FOR UPDATE")
        .bind(&org)
        .fetch_one(&mut *tx)
        .await?;
    tenant(&mut tx, &org).await?;
    if let Some(cached) = check_idempotency(&mut tx, &u.login, key, &hash).await? {
        tx.commit().await?;
        return Ok(no_store_json(cached));
    }

    let row = q(
        "SELECT applicant_login, req_number, version, status, blocks, rejected_blocks, reviewed_at, history
         FROM personal_card_request
         WHERE org=$1 AND id=$2
         FOR UPDATE",
    )
    .bind(&org)
    .bind(&id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(missing)?;
    let owner_login: String = row.get("applicant_login");
    require(owner_login == u.login, missing())?;
    let cur_version: i32 = row.get("version");
    let cur_status: String = row.get("status");
    let req_number: String = row.get("req_number");
    let cur_blocks: V = row.get("blocks");
    let cur_rejected: V = row.get("rejected_blocks");
    let reviewed_at: Option<chrono::DateTime<Utc>> = row.get("reviewed_at");
    let cur_history: V = row.get("history");

    if let Some(v_raw) = body.get("version").and_then(V::as_i64) {
        require(
            i32::try_from(v_raw).ok() == Some(cur_version),
            Error(409, "Заявка уже изменена. Обновите страницу и повторите"),
        )?;
    }
    require(
        matches!(cur_status.as_str(), "draft" | "rejected"),
        Error(
            409,
            "Отправить можно только черновик или отклонённую заявку",
        ),
    )?;

    let scans = parse_scans_payload(&body)?;
    let new_scan_blocks: BTreeSet<String> = scans.iter().map(|s| s.block.clone()).collect();
    let merged_raw = if let Some(patch) = body.get("blocks") {
        merge_blocks(&cur_blocks, patch)
    } else {
        cur_blocks
    };
    let (blocks, filled_blocks) = normalize_blocks(&merged_raw, true)?;

    let next_version = if cur_status == "rejected" {
        cur_version + 1
    } else {
        cur_version
    };
    let existing_scan_blocks: BTreeSet<String> = scalar::<_, String>(
        "SELECT DISTINCT block FROM personal_card_scan WHERE org=$1 AND request_id=$2",
    )
    .bind(&org)
    .bind(&id)
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .collect();
    let rejected_keys = rejected_block_keys(&cur_rejected);
    let mut effective_new = new_scan_blocks.clone();
    if cur_status == "rejected"
        && let Some(ts) = reviewed_at
    {
        let uploaded_after: Vec<String> = scalar(
            "SELECT DISTINCT block FROM personal_card_scan
             WHERE org=$1 AND request_id=$2 AND created_at > $3",
        )
        .bind(&org)
        .bind(&id)
        .bind(ts)
        .fetch_all(&mut *tx)
        .await?;
        effective_new.extend(uploaded_after);
    }
    verify_block_scans(
        &filled_blocks,
        &existing_scan_blocks,
        &effective_new,
        &rejected_keys,
    )?;

    insert_scans(&mut tx, &org, &id, next_version, &u.login, &scans).await?;
    let hist_action = if cur_status == "rejected" {
        "Повторная отправка после замечаний"
    } else {
        "Отправлено в кадры"
    };
    let history = append_history(
        &cur_history,
        history_entry(&u.login, &u.role, hist_action, None),
    );
    q("UPDATE personal_card_request
         SET version=$3, status='submitted', blocks=$4, rejected_blocks='{}'::jsonb,
             submitted_at=now(), history=$5, updated_at=now()
         WHERE org=$1 AND id=$2")
    .bind(&org)
    .bind(&id)
    .bind(next_version)
    .bind(&blocks)
    .bind(&history)
    .execute(&mut *tx)
    .await?;

    let notice_body = format!(
        "Поступила заявка № {req_number} (версия {next_version}) на проверку личной карточки"
    );
    emit_notice(
        &mut tx,
        &org,
        None,
        Some("hr"),
        "Заявка на заполнение личной карточки",
        &notice_body,
        "personal_card",
        Some("hrdocs"),
        Some(&id),
    )
    .await?;
    audit(
        &mut tx,
        &org,
        &u.login,
        "Отправка личной карточки",
        &req_number,
    )
    .await?;

    let reply = json!({
        "id": id,
        "reqNumber": req_number,
        "version": next_version,
        "status": "submitted"
    });
    store_idempotency(&mut tx, &u.login, key, &hash, &reply).await?;
    tx.commit().await?;
    Ok(no_store_json(reply))
}

pub async fn decide_personal_card(
    State(pool): State<PgPool>,
    Path((org, id)): Path<(String, String)>,
    h: HeaderMap,
    Json(body): Json<V>,
) -> Result<Response> {
    let key = idempotency_key(&h)?;
    let hash = digest(&format!("personal-card/decide/{org}/{id}/{body}"));
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, true).await?;
    if !is_org_hr(&u) {
        let audit_org = if u.all_orgs { &u.home_org } else { &org };
        audit(
            &mut tx,
            audit_org,
            &u.login,
            "Отказ в доступе",
            "Проверка личной карточки",
        )
        .await?;
        tx.commit().await?;
        return Err(denied());
    }
    q("SELECT id FROM org WHERE id=$1 FOR UPDATE")
        .bind(&org)
        .fetch_one(&mut *tx)
        .await?;
    tenant(&mut tx, &org).await?;
    if let Some(cached) = check_idempotency(&mut tx, &u.login, key, &hash).await? {
        tx.commit().await?;
        return Ok(no_store_json(cached));
    }

    let action = field(&body, "action")?;
    require(matches!(action, "accept" | "reject"), invalid())?;
    let expected_version = body["version"]
        .as_i64()
        .and_then(|n| i32::try_from(n).ok())
        .filter(|n| *n > 0)
        .ok_or(Error(422, "Укажите проверяемую версию заявки"))?;
    let hr_comment = opt_field(&body, "comment")?;

    let row = q(
        "SELECT person, applicant_login, req_number, version, status, blocks, history
         FROM personal_card_request
         WHERE org=$1 AND id=$2
         FOR UPDATE",
    )
    .bind(&org)
    .bind(&id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(missing)?;
    let person: String = row.get("person");
    let applicant_login: String = row.get("applicant_login");
    let req_number: String = row.get("req_number");
    let cur_version: i32 = row.get("version");
    let cur_status: String = row.get("status");
    let blocks: V = row.get("blocks");
    let cur_history: V = row.get("history");

    if applicant_login == u.login {
        audit(
            &mut tx,
            &org,
            &u.login,
            "Отказ в доступе",
            "Попытка самоутверждения личной карточки",
        )
        .await?;
        tx.commit().await?;
        return Err(Error(403, "Нельзя проверять собственную заявку"));
    }
    require(
        cur_version == expected_version,
        Error(409, "Версия заявки устарела. Обновите очередь и повторите"),
    )?;
    require(
        cur_status == "submitted",
        Error(409, "Заявка не находится на проверке в кадрах"),
    )?;

    let next_status = if action == "accept" {
        if let Some(passport) = blocks.get("passport").filter(|p| p.is_object()) {
            q("UPDATE employee
                 SET passport_data=$3, pd_verified_at=now(), pd_verified_by=$4, version=version+1
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&person)
            .bind(passport)
            .bind(&u.login)
            .execute(&mut *tx)
            .await?;
        }
        if let Some(snils) = blocks
            .get("snils")
            .and_then(|s| s.get("number"))
            .and_then(V::as_str)
        {
            q("UPDATE employee
                 SET snils=$3, pd_verified_at=now(), pd_verified_by=$4, version=version+1
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&person)
            .bind(snils)
            .bind(&u.login)
            .execute(&mut *tx)
            .await?;
        }
        if let Some(inn) = blocks
            .get("inn")
            .and_then(|s| s.get("number"))
            .and_then(V::as_str)
        {
            q("UPDATE employee
                 SET inn=$3, pd_verified_at=now(), pd_verified_by=$4, version=version+1
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&person)
            .bind(inn)
            .bind(&u.login)
            .execute(&mut *tx)
            .await?;
        }
        let history = append_history(
            &cur_history,
            history_entry(&u.login, &u.role, "Принято кадрами", hr_comment),
        );
        q("UPDATE personal_card_request
             SET status='accepted', rejected_blocks='{}'::jsonb, hr_comment=$3,
                 reviewed_by=$4, reviewed_at=now(), history=$5, updated_at=now()
             WHERE org=$1 AND id=$2")
        .bind(&org)
        .bind(&id)
        .bind(hr_comment)
        .bind(&u.login)
        .bind(&history)
        .execute(&mut *tx)
        .await?;

        let notice_body = format!("Заявка № {req_number} проверена и принята отделом кадров");
        emit_notice(
            &mut tx,
            &org,
            Some(&person),
            None,
            "Личная карточка принята",
            &notice_body,
            "personal_card",
            Some("hrdocs"),
            Some(&id),
        )
        .await?;
        audit(
            &mut tx,
            &org,
            &u.login,
            "Подтверждение личной карточки",
            &req_number,
        )
        .await?;
        "accepted"
    } else {
        let rejected = validate_rejected_blocks(&body["rejectedBlocks"])?;
        let history = append_history(
            &cur_history,
            history_entry(&u.login, &u.role, "Отклонено с замечаниями", hr_comment),
        );
        q("UPDATE personal_card_request
             SET status='rejected', rejected_blocks=$3, hr_comment=$4,
                 reviewed_by=$5, reviewed_at=now(), history=$6, updated_at=now()
             WHERE org=$1 AND id=$2")
        .bind(&org)
        .bind(&id)
        .bind(&rejected)
        .bind(hr_comment)
        .bind(&u.login)
        .bind(&history)
        .execute(&mut *tx)
        .await?;

        let notice_body = format!("Заявка № {req_number} возвращена на исправление");
        emit_notice(
            &mut tx,
            &org,
            Some(&person),
            None,
            "Личная карточка возвращена",
            &notice_body,
            "personal_card",
            Some("hrdocs"),
            Some(&id),
        )
        .await?;
        audit(
            &mut tx,
            &org,
            &u.login,
            "Отклонение личной карточки",
            &req_number,
        )
        .await?;
        "rejected"
    };

    let reply = json!({
        "id": id,
        "reqNumber": req_number,
        "version": cur_version,
        "status": next_status
    });
    store_idempotency(&mut tx, &u.login, key, &hash, &reply).await?;
    tx.commit().await?;
    Ok(no_store_json(reply))
}

// ============================================================================
// Routing helpers for HR moves (pure, unit-tested)
// ============================================================================

fn compute_route_code(op: &str, applicant_role: &str) -> Result<&'static str> {
    let is_manager = applicant_role == "manager";
    match (op, is_manager) {
        ("transfer_org", false) => Ok("1C"),
        ("transfer_org", true) => Ok("1P"),
        ("change_job", false) => Ok("2C"),
        ("change_job", true) => Ok("2P"),
        ("add_job", false) => Ok("3C"),
        ("add_job", true) => Ok("3P"),
        ("add_org", false) => Ok("4C"),
        ("add_org", true) => Ok("4P"),
        _ => Err(Error(422, "Недопустимый тип кадровой операции")),
    }
}

fn initial_submit_routing(
    applicant_role: &str,
    has_supervisor: bool,
) -> (&'static str, &'static str) {
    if applicant_role == "manager" || !has_supervisor {
        ("hr_processing", "hr")
    } else {
        ("manager_review", "manager")
    }
}

fn employer_doc_kind(op: &str) -> &'static str {
    match op {
        "transfer_org" => "Приказ о переводе к другому работодателю / соглашение о переводе",
        "change_job" => "Дополнительное соглашение и приказ о переводе",
        "add_job" => "Дополнительное соглашение о совмещении / внутреннем совместительстве",
        "add_org" => "Трудовой договор о внешнем совместительстве",
        _ => "Кадровый документ",
    }
}

#[allow(clippy::too_many_arguments)]
fn build_move_summary(
    op: &str,
    applicant_role: &str,
    has_supervisor: bool,
    source_assignment: Option<&V>,
    other_active: &[V],
    target_org: &str,
    target_dept: &str,
    target_job: &str,
    is_manager_role: bool,
) -> V {
    let ends_source = matches!(op, "transfer_org" | "change_job");
    let will_end = if ends_source {
        source_assignment.cloned().unwrap_or(V::Null)
    } else {
        V::Null
    };
    let mut will_keep = other_active.to_vec();
    if !ends_source && let Some(src) = source_assignment {
        will_keep.insert(0, src.clone());
    }
    let (_, approver_role) = initial_submit_routing(applicant_role, has_supervisor);
    json!({
        "willEnd": will_end,
        "willKeep": will_keep,
        "willAdd": {
            "orgId": target_org,
            "dept": target_dept,
            "job": target_job,
            "isManagerRole": is_manager_role
        },
        "approverRole": approver_role,
        "docEmployer": employer_doc_kind(op)
    })
}

fn is_self_restricted_action(action: &str) -> bool {
    matches!(
        action,
        "manager_approve"
            | "manager_return"
            | "manager_reject"
            | "hr_approve"
            | "hr_return"
            | "hr_reject"
            | "hr_prepare_doc"
            | "sign_employer"
            | "apply"
    )
}

fn check_no_self_action(action: &str, applicant_login: &str, actor_login: &str) -> Result<()> {
    if is_self_restricted_action(action) && applicant_login == actor_login {
        return Err(Error(
            403,
            "Нельзя согласовывать или применять собственное заявление",
        ));
    }
    Ok(())
}

// ============================================================================
// Assignments & HR moves HTTP handlers
// ============================================================================

pub async fn list_assignments(
    State(pool): State<PgPool>,
    Path(org): Path<String>,
    Query(params): Query<HashMap<String, String>>,
    h: HeaderMap,
) -> Result<Response> {
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, false).await?;
    if !is_org_employee(&u) {
        tx.commit().await?;
        return Err(denied());
    }
    tenant(&mut tx, &org).await?;

    let mine = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id', a.id,
            'orgId', a.org,
            'orgCode', o.code,
            'orgTitle', o.title,
            'person', a.person,
            'dept', a.dept,
            'job', a.job,
            'managerId', a.manager_id,
            'serviceRole', a.service_role,
            'basis', a.basis,
            'validFrom', a.valid_from,
            'validTo', a.valid_to,
            'isPrimary', a.is_primary,
            'status', a.status,
            'version', a.version
         )
         FROM employee_assignment a
         JOIN org o ON o.id=a.org
         WHERE a.org=$1 AND a.person=$2
         ORDER BY (a.status='active') DESC, a.is_primary DESC, a.valid_from DESC, a.id",
    )
    .bind(&org)
    .bind(&u.person)
    .fetch_all(&mut *tx)
    .await?;

    let orgs = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id', o.id,
            'code', o.code,
            'title', o.title,
            'city', o.city,
            'hq', o.hq
         )
         FROM org o
         ORDER BY o.code NULLS LAST, o.title",
    )
    .fetch_all(&mut *tx)
    .await?;

    let target_org = params
        .get("targetOrg")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(org.as_str());
    let target_exists: bool = scalar("SELECT EXISTS(SELECT FROM org WHERE id=$1)")
        .bind(target_org)
        .fetch_one(&mut *tx)
        .await?;
    require(target_exists, missing())?;

    // Temporarily switch tenant ONLY to read published active department entries
    // of the selected target entity (no staff names or internal docs leaked).
    tenant(&mut tx, target_org).await?;
    let published_targets = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id', d.id,
            'orgId', d.org,
            'name', d.name,
            'parent', d.parent,
            'hasManager', d.manager IS NOT NULL
         )
         FROM department d
         WHERE d.org=$1 AND d.status='active'
         ORDER BY d.name",
    )
    .bind(target_org)
    .fetch_all(&mut *tx)
    .await?;
    tenant(&mut tx, &org).await?;

    tx.commit().await?;
    Ok(no_store_json(json!({
        "mine": mine,
        "publishedTargets": published_targets,
        "orgs": orgs
    })))
}

async fn fetch_moves_sql(
    db: &mut PgConnection,
    org: &str,
    where_clause: &str,
    bind_login: Option<&str>,
    bind_person: Option<&str>,
) -> Result<Vec<V>> {
    let sql = format!(
        "SELECT jsonb_build_object(
            'id', r.id,
            'orgId', r.org,
            'orgCode', o.code,
            'orgTitle', o.title,
            'transferGroupId', r.transfer_group_id,
            'op', r.op,
            'routeCode', r.route_code,
            'applicantPerson', r.applicant_person,
            'applicantLogin', r.applicant_login,
            'applicantName', (SELECT e.name FROM employee e WHERE e.org=r.org AND e.id=r.applicant_person),
            'applicantDept', (SELECT e.dept FROM employee e WHERE e.org=r.org AND e.id=r.applicant_person),
            'applicantRole', r.applicant_role,
            'sourceAssignmentId', r.source_assignment_id,
            'targetOrg', r.target_org,
            'targetOrgTitle', t_o.title,
            'targetDept', r.target_dept,
            'targetJob', r.target_job,
            'targetManagerId', r.target_manager_id,
            'isManagerRole', r.is_manager_role,
            'effectiveDate', r.effective_date,
            'endDate', r.end_date,
            'reason', r.reason,
            'basis', r.basis,
            'status', r.status,
            'currentOwnerRole', r.current_owner_role,
            'version', r.version,
            'summary', r.summary,
            'history', r.history,
            'managerDecidedBy', r.manager_decided_by,
            'managerDecidedAt', r.manager_decided_at,
            'hrDecidedBy', r.hr_decided_by,
            'hrDecidedAt', r.hr_decided_at,
            'appliedAt', r.applied_at,
            'comment', r.comment,
            'createdAt', r.created_at,
            'updatedAt', r.updated_at,
            'docs', coalesce((
                SELECT jsonb_agg(jsonb_build_object(
                    'id', d.id,
                    'kind', d.kind,
                    'title', d.title,
                    'docNumber', d.doc_number,
                    'version', d.version,
                    'basis', d.basis,
                    'employeeSignedAt', d.employee_signed_at,
                    'employerSignedAt', d.employer_signed_at,
                    'employerSigner', d.employer_signer,
                    'ackAt', d.ack_at,
                    'scanRef', d.scan_ref,
                    'originalLocation', d.original_location,
                    'createdAt', d.created_at
                ) ORDER BY d.created_at ASC)
                FROM hr_change_doc d
                WHERE d.org=r.org AND d.request_id=r.id
            ), '[]'::jsonb)
         )
         FROM hr_change_request r
         JOIN org o ON o.id=r.org
         JOIN org t_o ON t_o.id=r.target_org
         WHERE {where_clause}
         ORDER BY r.updated_at DESC"
    );
    let mut query = scalar::<_, V>(&sql).bind(org);
    if let Some(login) = bind_login {
        query = query.bind(login);
    }
    if let Some(person) = bind_person {
        query = query.bind(person);
    }
    Ok(query.fetch_all(db).await?)
}

pub async fn list_hr_moves(
    State(pool): State<PgPool>,
    Path(org): Path<String>,
    h: HeaderMap,
) -> Result<Response> {
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, false).await?;
    if !is_org_employee(&u) {
        tx.commit().await?;
        return Err(denied());
    }
    tenant(&mut tx, &org).await?;

    let mut mine = fetch_moves_sql(
        &mut tx,
        &org,
        "r.org=$1 AND r.applicant_login=$2",
        Some(&u.login),
        None,
    )
    .await?;

    // Include paired mirror requests in target orgs strictly for the SAME applicant login & transfer_group_id.
    let paired_targets: Vec<(String, String)> = sqlx::query_as(
        "SELECT DISTINCT target_org, transfer_group_id
         FROM hr_change_request
         WHERE org=$1 AND applicant_login=$2
           AND transfer_group_id IS NOT NULL
           AND target_org<>$1",
    )
    .bind(&org)
    .bind(&u.login)
    .fetch_all(&mut *tx)
    .await?;
    for (target_org, grp_id) in paired_targets {
        tenant(&mut tx, &target_org).await?;
        let mut paired = scalar::<_, V>(
            "SELECT jsonb_build_object(
                'id', r.id, 'orgId', r.org, 'orgCode', o.code, 'orgTitle', o.title,
                'transferGroupId', r.transfer_group_id, 'op', r.op, 'routeCode', r.route_code,
                'applicantPerson', r.applicant_person, 'applicantLogin', r.applicant_login,
                'applicantRole', r.applicant_role, 'targetOrg', r.target_org,
                'targetOrgTitle', t_o.title, 'targetDept', r.target_dept, 'targetJob', r.target_job,
                'effectiveDate', r.effective_date, 'endDate', r.end_date, 'reason', r.reason,
                'status', r.status, 'currentOwnerRole', r.current_owner_role, 'version', r.version,
                'summary', r.summary, 'history', r.history, 'createdAt', r.created_at, 'updatedAt', r.updated_at,
                'docs', '[]'::jsonb
             )
             FROM hr_change_request r
             JOIN org o ON o.id=r.org
             JOIN org t_o ON t_o.id=r.target_org
             WHERE r.org=$1 AND r.transfer_group_id=$2 AND r.applicant_login=$3",
        )
        .bind(&target_org)
        .bind(&grp_id)
        .bind(&u.login)
        .fetch_all(&mut *tx)
        .await?;
        mine.append(&mut paired);
    }
    tenant(&mut tx, &org).await?;

    let manager_queue = if u.role == "manager" {
        fetch_moves_sql(
            &mut tx,
            &org,
            "r.org=$1 AND r.status='manager_review'
               AND r.applicant_role<>'manager'
               AND r.applicant_login<>$2
               AND (
                   EXISTS(SELECT FROM employee_supervisor s
                          WHERE s.org=r.org AND s.supervisor=$3 AND s.person=r.applicant_person)
                   OR EXISTS(SELECT FROM employee target JOIN employee mgr ON mgr.org=target.org
                             WHERE target.org=r.org AND target.id=r.applicant_person
                               AND mgr.id=$3 AND target.dept=mgr.dept)
               )",
            Some(&u.login),
            Some(&u.person),
        )
        .await?
    } else {
        vec![]
    };

    let hr_queue = if is_org_hr(&u) {
        fetch_moves_sql(&mut tx, &org, "r.org=$1 AND r.status<>'draft'", None, None).await?
    } else {
        vec![]
    };

    tx.commit().await?;
    Ok(no_store_json(json!({
        "mine": mine,
        "managerQueue": manager_queue,
        "hrQueue": hr_queue
    })))
}

async fn has_dept_supervisor(db: &mut PgConnection, org: &str, person: &str) -> Result<bool> {
    Ok(scalar::<_, bool>(
        "SELECT EXISTS(SELECT FROM employee_supervisor WHERE org=$1 AND person=$2)",
    )
    .bind(org)
    .bind(person)
    .fetch_one(db)
    .await?)
}

pub async fn create_hr_move(
    State(pool): State<PgPool>,
    Path(org): Path<String>,
    h: HeaderMap,
    Json(body): Json<V>,
) -> Result<Response> {
    let key = idempotency_key(&h)?;
    let hash = digest(&format!("hr-moves/create/{org}/{body}"));
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, true).await?;
    if !is_org_employee(&u) {
        tx.commit().await?;
        return Err(denied());
    }
    q("SELECT id FROM org WHERE id=$1 FOR UPDATE")
        .bind(&org)
        .fetch_one(&mut *tx)
        .await?;
    tenant(&mut tx, &org).await?;
    if let Some(cached) = check_idempotency(&mut tx, &u.login, key, &hash).await? {
        tx.commit().await?;
        return Ok(no_store_json(cached));
    }

    let op = field(&body, "op")?;
    let route_code = compute_route_code(op, &u.role)?;
    let submit = body["submit"].as_bool().unwrap_or(false);
    let target_org = opt_field(&body, "targetOrg")?.unwrap_or(&org).to_owned();
    let target_dept = field(&body, "targetDept")?.to_owned();
    let target_job = field(&body, "targetJob")?.to_owned();
    let target_manager_id = opt_field(&body, "targetManagerId")?.map(str::to_owned);
    let is_manager_role = body["isManagerRole"].as_bool().unwrap_or(false);
    let reason = field(&body, "reason")?.to_owned();
    let basis = opt_field(&body, "basis")?.map(str::to_owned);
    let effective_date = field(&body, "effectiveDate")?
        .parse::<NaiveDate>()
        .map_err(|_| invalid())?;
    crate::commands::valid_year(effective_date.year())?;
    let end_date = match opt_field(&body, "endDate")? {
        Some(raw) => {
            let d = raw.parse::<NaiveDate>().map_err(|_| invalid())?;
            crate::commands::valid_year(d.year())?;
            require(
                d >= effective_date,
                Error(422, "Дата окончания раньше даты начала"),
            )?;
            Some(d)
        }
        None => None,
    };

    let target_exists: bool = scalar("SELECT EXISTS(SELECT FROM org WHERE id=$1)")
        .bind(&target_org)
        .fetch_one(&mut *tx)
        .await?;
    require(target_exists, Error(422, "Выбранная компания не найдена"))?;

    // Check target department is published/active in targetOrg.
    tenant(&mut tx, &target_org).await?;
    let dept_ok: bool = scalar(
        "SELECT EXISTS(SELECT FROM department WHERE org=$1 AND name=$2 AND status='active')",
    )
    .bind(&target_org)
    .bind(&target_dept)
    .fetch_one(&mut *tx)
    .await?;
    tenant(&mut tx, &org).await?;
    require(
        dept_ok,
        Error(422, "Целевое подразделение не найдено или расформировано"),
    )?;

    // Resolve source assignment (required or primary for change_job/transfer_org).
    let requested_src = opt_field(&body, "sourceAssignmentId")?.map(str::to_owned);
    let active_assignments = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id', id, 'orgId', org, 'dept', dept, 'job', job, 'isPrimary', is_primary
         )
         FROM employee_assignment
         WHERE org=$1 AND person=$2 AND status='active'
         ORDER BY is_primary DESC, valid_from DESC, id",
    )
    .bind(&org)
    .bind(&u.person)
    .fetch_all(&mut *tx)
    .await?;

    let source_assignment: Option<V> = if let Some(ref src_id) = requested_src {
        let found = active_assignments
            .iter()
            .find(|a| a["id"].as_str() == Some(src_id.as_str()))
            .cloned();
        require(
            found.is_some(),
            Error(422, "Выбранное назначение не найдено среди действующих"),
        )?;
        found
    } else {
        active_assignments.first().cloned()
    };
    let source_id = source_assignment
        .as_ref()
        .and_then(|a| a["id"].as_str())
        .map(str::to_owned);
    let other_active: Vec<V> = active_assignments
        .into_iter()
        .filter(|a| a["id"].as_str() != source_id.as_deref())
        .collect();

    let has_sup = has_dept_supervisor(&mut tx, &org, &u.person).await?;
    let summary = build_move_summary(
        op,
        &u.role,
        has_sup,
        source_assignment.as_ref(),
        &other_active,
        &target_org,
        &target_dept,
        &target_job,
        is_manager_role,
    );

    let (status, owner_role) = if submit {
        initial_submit_routing(&u.role, has_sup)
    } else {
        ("draft", "employee")
    };
    let transfer_group_id = if matches!(op, "transfer_org" | "add_org") && target_org != org {
        Some(format!("grp-{}", uid()))
    } else {
        None
    };

    let id = uid();
    let history = json!([history_entry(
        &u.login,
        &u.role,
        if submit {
            "Заявление подано"
        } else {
            "Черновик создан"
        },
        None,
    )]);

    q("INSERT INTO hr_change_request(
            id, org, transfer_group_id, op, route_code,
            applicant_person, applicant_login, applicant_role,
            source_assignment_id, target_org, target_dept, target_job,
            target_manager_id, is_manager_role, effective_date, end_date,
            reason, basis, status, current_owner_role, version, summary, history
         ) VALUES(
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,1,$21,$22
         )")
    .bind(&id)
    .bind(&org)
    .bind(&transfer_group_id)
    .bind(op)
    .bind(route_code)
    .bind(&u.person)
    .bind(&u.login)
    .bind(&u.role)
    .bind(&source_id)
    .bind(&target_org)
    .bind(&target_dept)
    .bind(&target_job)
    .bind(&target_manager_id)
    .bind(is_manager_role)
    .bind(effective_date)
    .bind(end_date)
    .bind(&reason)
    .bind(&basis)
    .bind(status)
    .bind(owner_role)
    .bind(&summary)
    .bind(&history)
    .execute(&mut *tx)
    .await?;

    // For cross-org transfer / external secondary job, create the mirror request in targetOrg
    // (NEVER invokes legacy dismissal or blocks access in org A!).
    if let Some(ref grp_id) = transfer_group_id {
        tenant(&mut tx, &target_org).await?;
        let mirror_id = uid();
        q("INSERT INTO hr_change_request(
                id, org, transfer_group_id, op, route_code,
                applicant_person, applicant_login, applicant_role,
                source_assignment_id, target_org, target_dept, target_job,
                target_manager_id, is_manager_role, effective_date, end_date,
                reason, basis, status, current_owner_role, version, summary, history
             ) VALUES(
                $1,$2,$3,$4,$5,$6,$7,$8,NULL,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,1,$20,$21
             )")
        .bind(&mirror_id)
        .bind(&target_org)
        .bind(grp_id)
        .bind(op)
        .bind(route_code)
        .bind(&u.person)
        .bind(&u.login)
        .bind(&u.role)
        .bind(&target_org)
        .bind(&target_dept)
        .bind(&target_job)
        .bind(&target_manager_id)
        .bind(is_manager_role)
        .bind(effective_date)
        .bind(end_date)
        .bind(&reason)
        .bind(&basis)
        .bind(if submit { "hr_processing" } else { "draft" })
        .bind(if submit { "hr" } else { "employee" })
        .bind(&summary)
        .bind(&history)
        .execute(&mut *tx)
        .await?;
        if submit {
            let mirror_body =
                format!("Входящее заявление {route_code} на {target_dept} / {target_job}");
            emit_notice(
                &mut tx,
                &target_org,
                None,
                Some("hr"),
                "Входящее кадровое заявление",
                &mirror_body,
                "hr_move",
                Some("hrdocs"),
                Some(&mirror_id),
            )
            .await?;
        }
        tenant(&mut tx, &org).await?;
    }

    if submit {
        let notice_body = format!("Заявление {route_code}: {target_dept} / {target_job}");
        emit_notice(
            &mut tx,
            &org,
            None,
            Some(owner_role),
            "Новое кадровое заявление",
            &notice_body,
            "hr_move",
            Some("hrdocs"),
            Some(&id),
        )
        .await?;
    }

    audit(
        &mut tx,
        &org,
        &u.login,
        if submit {
            "Подача кадрового заявления"
        } else {
            "Создание черновика кадрового заявления"
        },
        &format!("{route_code}:{id}"),
    )
    .await?;

    let reply = json!({
        "id": id,
        "transferGroupId": transfer_group_id,
        "routeCode": route_code,
        "status": status,
        "currentOwnerRole": owner_role,
        "version": 1,
        "summary": summary
    });
    store_idempotency(&mut tx, &u.login, key, &hash, &reply).await?;
    tx.commit().await?;
    Ok(no_store_json(reply))
}

pub async fn action_hr_move(
    State(pool): State<PgPool>,
    Path((org, id)): Path<(String, String)>,
    h: HeaderMap,
    Json(body): Json<V>,
) -> Result<Response> {
    let key = idempotency_key(&h)?;
    let hash = digest(&format!("hr-moves/action/{org}/{id}/{body}"));
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, true).await?;
    if !is_org_employee(&u) {
        tx.commit().await?;
        return Err(denied());
    }
    q("SELECT id FROM org WHERE id=$1 FOR UPDATE")
        .bind(&org)
        .fetch_one(&mut *tx)
        .await?;
    tenant(&mut tx, &org).await?;
    if let Some(cached) = check_idempotency(&mut tx, &u.login, key, &hash).await? {
        tx.commit().await?;
        return Ok(no_store_json(cached));
    }

    let action = field(&body, "action")?;
    let expected_version = body["version"]
        .as_i64()
        .and_then(|n| i32::try_from(n).ok())
        .filter(|n| *n > 0)
        .ok_or(Error(422, "Укажите текущую версию заявления"))?;
    let comment = opt_field(&body, "comment")?;

    let row = q(
        "SELECT id, op, route_code, applicant_person, applicant_login, applicant_role,
                source_assignment_id, target_org, target_dept, target_job,
                target_manager_id, is_manager_role, effective_date, end_date, basis,
                status, current_owner_role, version, history
         FROM hr_change_request
         WHERE org=$1 AND id=$2
         FOR UPDATE",
    )
    .bind(&org)
    .bind(&id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(missing)?;

    let op: String = row.get("op");
    let route_code: String = row.get("route_code");
    let applicant_person: String = row.get("applicant_person");
    let applicant_login: String = row.get("applicant_login");
    let applicant_role: String = row.get("applicant_role");
    let source_assignment_id: Option<String> = row.get("source_assignment_id");
    let target_org: String = row.get("target_org");
    let target_dept: String = row.get("target_dept");
    let target_job: String = row.get("target_job");
    let target_manager_id: Option<String> = row.get("target_manager_id");
    let is_manager_role: bool = row.get("is_manager_role");
    let effective_date: NaiveDate = row.get("effective_date");
    let end_date: Option<NaiveDate> = row.get("end_date");
    let req_basis: Option<String> = row.get("basis");
    let cur_status: String = row.get("status");
    let cur_version: i32 = row.get("version");
    let cur_history: V = row.get("history");

    require(
        cur_version == expected_version,
        Error(
            409,
            "Версия заявления устарела. Обновите данные и повторите",
        ),
    )?;

    if let Err(err) = check_no_self_action(action, &applicant_login, &u.login) {
        audit(
            &mut tx,
            &org,
            &u.login,
            "Отказ в доступе",
            "Попытка самоутверждения кадрового заявления",
        )
        .await?;
        tx.commit().await?;
        return Err(err);
    }

    let next_version = cur_version + 1;
    let (next_status, next_owner, audit_label) = match action {
        "submit" => {
            require(applicant_login == u.login, denied())?;
            require(
                matches!(cur_status.as_str(), "draft" | "returned"),
                Error(
                    409,
                    "Отправить можно только черновик или возвращённое заявление",
                ),
            )?;
            let has_sup = has_dept_supervisor(&mut tx, &org, &applicant_person).await?;
            let (st, owner) = initial_submit_routing(&applicant_role, has_sup);
            let history = append_history(
                &cur_history,
                history_entry(&u.login, &u.role, "Заявление отправлено", comment),
            );
            q("UPDATE hr_change_request
                 SET status=$3, current_owner_role=$4, version=$5, comment=$6,
                     history=$7, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(st)
            .bind(owner)
            .bind(next_version)
            .bind(comment)
            .bind(&history)
            .execute(&mut *tx)
            .await?;
            emit_notice(
                &mut tx,
                &org,
                None,
                Some(owner),
                "Кадровое заявление на рассмотрение",
                &format!("Заявление {route_code}: {target_dept} / {target_job}"),
                "hr_move",
                Some("hrdocs"),
                Some(&id),
            )
            .await?;
            (st, owner, "Подача кадрового заявления")
        }
        "withdraw" => {
            require(applicant_login == u.login, denied())?;
            require(
                matches!(
                    cur_status.as_str(),
                    "draft"
                        | "submitted"
                        | "manager_review"
                        | "hr_processing"
                        | "returned"
                        | "awaiting_signatures"
                ),
                Error(409, "Заявление уже завершено"),
            )?;
            let history = append_history(
                &cur_history,
                history_entry(&u.login, &u.role, "Отозвано заявителем", comment),
            );
            q("UPDATE hr_change_request
                 SET status='cancelled', current_owner_role='employee', version=$3,
                     comment=$4, history=$5, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(next_version)
            .bind(comment)
            .bind(&history)
            .execute(&mut *tx)
            .await?;
            ("cancelled", "employee", "Отзыв кадрового заявления")
        }
        "manager_approve" | "manager_return" | "manager_reject" => {
            u.allow(&["manager"])?;
            require(
                applicant_role != "manager",
                Error(403, "Заявления руководителей согласует только отдел кадров"),
            )?;
            require(
                cur_status == "manager_review",
                Error(409, "Заявление не ожидает решения руководителя"),
            )?;
            if action != "manager_approve" {
                require(
                    comment.is_some(),
                    Error(422, "Укажите комментарий к решению"),
                )?;
            }
            let (st, owner, h_act, a_lbl) = match action {
                "manager_approve" => (
                    "hr_processing",
                    "hr",
                    "Согласовано руководителем",
                    "Согласование кадрового заявления руководителем",
                ),
                "manager_return" => (
                    "returned",
                    "employee",
                    "Возвращено руководителем",
                    "Возврат кадрового заявления руководителем",
                ),
                _ => (
                    "rejected",
                    "employee",
                    "Отклонено руководителем",
                    "Отклонение кадрового заявления руководителем",
                ),
            };
            let history = append_history(
                &cur_history,
                history_entry(&u.login, &u.role, h_act, comment),
            );
            q("UPDATE hr_change_request
                 SET status=$3, current_owner_role=$4, version=$5, comment=$6,
                     manager_decided_by=$7, manager_decided_at=now(),
                     history=$8, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(st)
            .bind(owner)
            .bind(next_version)
            .bind(comment)
            .bind(&u.login)
            .bind(&history)
            .execute(&mut *tx)
            .await?;
            emit_notice(
                &mut tx,
                &org,
                if owner == "employee" {
                    Some(&applicant_person)
                } else {
                    None
                },
                if owner == "hr" { Some("hr") } else { None },
                h_act,
                &format!("Заявление {route_code}: {target_dept} / {target_job}"),
                "hr_move",
                Some("hrdocs"),
                Some(&id),
            )
            .await?;
            (st, owner, a_lbl)
        }
        "hr_approve" | "hr_return" | "hr_reject" => {
            require(is_org_hr(&u), denied())?;
            if action == "hr_approve" {
                require(
                    cur_status == "hr_processing",
                    Error(409, "Заявление не находится в работе у кадров"),
                )?;
            } else {
                require(
                    matches!(
                        cur_status.as_str(),
                        "hr_processing" | "awaiting_signatures" | "scheduled"
                    ),
                    Error(409, "Недопустимый статус для решения кадров"),
                )?;
                require(
                    comment.is_some(),
                    Error(422, "Укажите комментарий к решению"),
                )?;
            }
            let (st, owner, h_act, a_lbl) = match action {
                "hr_approve" => (
                    "awaiting_signatures",
                    "employee",
                    "Одобрено кадрами — ожидает подписей",
                    "Одобрение кадрового заявления кадрами",
                ),
                "hr_return" => (
                    "returned",
                    "employee",
                    "Возвращено кадрами",
                    "Возврат кадрового заявления кадрами",
                ),
                _ => (
                    "rejected",
                    "employee",
                    "Отклонено кадрами",
                    "Отклонение кадрового заявления кадрами",
                ),
            };
            let history = append_history(
                &cur_history,
                history_entry(&u.login, &u.role, h_act, comment),
            );
            q("UPDATE hr_change_request
                 SET status=$3, current_owner_role=$4, version=$5, comment=$6,
                     hr_decided_by=$7, hr_decided_at=now(),
                     history=$8, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(st)
            .bind(owner)
            .bind(next_version)
            .bind(comment)
            .bind(&u.login)
            .bind(&history)
            .execute(&mut *tx)
            .await?;
            emit_notice(
                &mut tx,
                &org,
                Some(&applicant_person),
                None,
                h_act,
                &format!("Заявление {route_code}: {target_dept} / {target_job}"),
                "hr_move",
                Some("hrdocs"),
                Some(&id),
            )
            .await?;
            (st, owner, a_lbl)
        }
        "hr_prepare_doc" => {
            require(is_org_hr(&u), denied())?;
            require(
                matches!(cur_status.as_str(), "hr_processing" | "awaiting_signatures"),
                Error(409, "Подготовка документа недоступна на текущем этапе"),
            )?;
            let kind = field(&body, "kind")?;
            let title = field(&body, "title")?;
            let doc_number = opt_field(&body, "docNumber")?;
            let doc_basis = opt_field(&body, "basis")?;
            let scan_ref = opt_field(&body, "scanRef")?;
            let orig_loc = opt_field(&body, "originalLocation")?;
            q("INSERT INTO hr_change_doc(
                    id, org, request_id, kind, title, doc_number, version,
                    basis, scan_ref, original_location
                 ) VALUES($1,$2,$3,$4,$5,$6,1,$7,$8,$9)")
            .bind(uid())
            .bind(&org)
            .bind(&id)
            .bind(kind)
            .bind(title)
            .bind(doc_number)
            .bind(doc_basis)
            .bind(scan_ref)
            .bind(orig_loc)
            .execute(&mut *tx)
            .await?;
            let history = append_history(
                &cur_history,
                history_entry(
                    &u.login,
                    &u.role,
                    "Подготовлен кадровый документ",
                    Some(title),
                ),
            );
            q("UPDATE hr_change_request
                 SET status='awaiting_signatures', current_owner_role='employee',
                     version=$3, hr_decided_by=coalesce(hr_decided_by,$4),
                     hr_decided_at=coalesce(hr_decided_at,now()),
                     history=$5, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(next_version)
            .bind(&u.login)
            .bind(&history)
            .execute(&mut *tx)
            .await?;
            emit_notice(
                &mut tx,
                &org,
                Some(&applicant_person),
                None,
                "Документ на подписание",
                &format!("Подготовлен документ по заявлению {route_code}"),
                "hr_move",
                Some("hrdocs"),
                Some(&id),
            )
            .await?;
            (
                "awaiting_signatures",
                "employee",
                "Подготовка документа по кадровому заявлению",
            )
        }
        "sign_employee" => {
            require(applicant_login == u.login, denied())?;
            require(
                cur_status == "awaiting_signatures",
                Error(409, "Заявление не ожидает подписи сотрудника"),
            )?;
            let doc_id = opt_field(&body, "docId")?;
            let affected = if let Some(did) = doc_id {
                q("UPDATE hr_change_doc
                     SET employee_signed_at=now(), ack_at=now()
                     WHERE org=$1 AND request_id=$2 AND id=$3 AND employee_signed_at IS NULL")
                .bind(&org)
                .bind(&id)
                .bind(did)
                .execute(&mut *tx)
                .await?
                .rows_affected()
            } else {
                q("UPDATE hr_change_doc
                     SET employee_signed_at=now(), ack_at=now()
                     WHERE org=$1 AND request_id=$2 AND employee_signed_at IS NULL")
                .bind(&org)
                .bind(&id)
                .execute(&mut *tx)
                .await?
                .rows_affected()
            };
            require(
                affected > 0,
                Error(409, "Нет документов для подписания сотрудником"),
            )?;
            let history = append_history(
                &cur_history,
                history_entry(&u.login, &u.role, "Подписано сотрудником", comment),
            );
            q("UPDATE hr_change_request
                 SET version=$3, history=$4, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(next_version)
            .bind(&history)
            .execute(&mut *tx)
            .await?;
            (
                "awaiting_signatures",
                "hr",
                "Подписание кадрового документа сотрудником",
            )
        }
        "sign_employer" => {
            u.allow(&["hr", "director"])?;
            require(
                cur_status == "awaiting_signatures",
                Error(409, "Заявление не ожидает подписи работодателя"),
            )?;
            let doc_id = opt_field(&body, "docId")?;
            let affected = if let Some(did) = doc_id {
                q("UPDATE hr_change_doc
                     SET employer_signed_at=now(), employer_signer=$4
                     WHERE org=$1 AND request_id=$2 AND id=$3 AND employer_signed_at IS NULL")
                .bind(&org)
                .bind(&id)
                .bind(did)
                .bind(&u.login)
                .execute(&mut *tx)
                .await?
                .rows_affected()
            } else {
                q("UPDATE hr_change_doc
                     SET employer_signed_at=now(), employer_signer=$3
                     WHERE org=$1 AND request_id=$2 AND employer_signed_at IS NULL")
                .bind(&org)
                .bind(&id)
                .bind(&u.login)
                .execute(&mut *tx)
                .await?
                .rows_affected()
            };
            require(
                affected > 0,
                Error(409, "Нет документов для подписания работодателем"),
            )?;
            let history = append_history(
                &cur_history,
                history_entry(&u.login, &u.role, "Подписано работодателем", comment),
            );
            q("UPDATE hr_change_request
                 SET version=$3, history=$4, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(next_version)
            .bind(&history)
            .execute(&mut *tx)
            .await?;
            (
                "awaiting_signatures",
                "hr",
                "Подписание кадрового документа работодателем",
            )
        }
        "apply" => {
            require(is_org_hr(&u), denied())?;
            require(
                matches!(cur_status.as_str(), "awaiting_signatures" | "scheduled"),
                Error(409, "Нельзя применить заявление на текущем этапе"),
            )?;
            let (total_docs, unsigned_docs): (i64, i64) = sqlx::query_as(
                "SELECT count(*),
                        count(*) FILTER (WHERE employee_signed_at IS NULL OR employer_signed_at IS NULL)
                 FROM hr_change_doc
                 WHERE org=$1 AND request_id=$2",
            )
            .bind(&org)
            .bind(&id)
            .fetch_one(&mut *tx)
            .await?;
            require(
                total_docs > 0 && unsigned_docs == 0,
                Error(
                    409,
                    "Не хватает подписей сторон на подготовленных документах",
                ),
            )?;

            let today = Utc::now().date_naive();
            let final_status = if effective_date > today {
                "scheduled"
            } else {
                "applied"
            };
            let new_asg_status = if effective_date > today {
                "scheduled"
            } else {
                "active"
            };

            let mut was_primary = false;
            if matches!(op.as_str(), "change_job" | "transfer_org")
                && let Some(ref src_id) = source_assignment_id
            {
                was_primary = scalar::<_, bool>(
                    "UPDATE employee_assignment
                     SET status='ended', valid_to=$4, version=version+1, updated_at=now()
                     WHERE org=$1 AND id=$2 AND person=$3 AND status='active'
                     RETURNING is_primary",
                )
                .bind(&org)
                .bind(src_id)
                .bind(&applicant_person)
                .bind(effective_date)
                .fetch_optional(&mut *tx)
                .await?
                .unwrap_or(false);
            }

            if target_org == org {
                let new_service_role = if is_manager_role {
                    "manager"
                } else {
                    "employee"
                };
                let make_primary = op == "change_job" && was_primary;
                let has_emp_in_org: bool =
                    scalar("SELECT EXISTS(SELECT FROM employee WHERE org=$1 AND id=$2)")
                        .bind(&org)
                        .bind(&applicant_person)
                        .fetch_one(&mut *tx)
                        .await?;
                if has_emp_in_org {
                    q("INSERT INTO employee_assignment(
                            id, org, person, dept, job, manager_id, service_role, basis,
                            valid_from, valid_to, is_primary, status, version
                         ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1)")
                    .bind(format!("asg-{}", uid()))
                    .bind(&org)
                    .bind(&applicant_person)
                    .bind(&target_dept)
                    .bind(&target_job)
                    .bind(&target_manager_id)
                    .bind(new_service_role)
                    .bind(&req_basis)
                    .bind(effective_date)
                    .bind(end_date)
                    .bind(make_primary)
                    .bind(new_asg_status)
                    .execute(&mut *tx)
                    .await?;

                    if op == "change_job" && effective_date <= today {
                        q("UPDATE employee
                             SET dept=$3, job=$4, version=version+1
                             WHERE org=$1 AND id=$2")
                        .bind(&org)
                        .bind(&applicant_person)
                        .bind(&target_dept)
                        .bind(&target_job)
                        .execute(&mut *tx)
                        .await?;
                    }
                }
            }

            let history = append_history(
                &cur_history,
                history_entry(
                    &u.login,
                    &u.role,
                    if final_status == "scheduled" {
                        "Запланировано к вступлению в силу"
                    } else {
                        "Кадровое изменение применено"
                    },
                    comment,
                ),
            );
            q("UPDATE hr_change_request
                 SET status=$3, current_owner_role='employee', version=$4,
                     applied_at=now(), comment=$5, history=$6, updated_at=now()
                 WHERE org=$1 AND id=$2")
            .bind(&org)
            .bind(&id)
            .bind(final_status)
            .bind(next_version)
            .bind(comment)
            .bind(&history)
            .execute(&mut *tx)
            .await?;

            emit_notice(
                &mut tx,
                &org,
                Some(&applicant_person),
                None,
                if final_status == "scheduled" {
                    "Кадровое изменение запланировано"
                } else {
                    "Кадровое изменение применено"
                },
                &format!("Заявление {route_code}: {target_dept} / {target_job}"),
                "hr_move",
                Some("hrdocs"),
                Some(&id),
            )
            .await?;
            (final_status, "employee", "Применение кадрового изменения")
        }
        _ => return Err(invalid()),
    };

    audit(
        &mut tx,
        &org,
        &u.login,
        audit_label,
        &format!("{route_code}:{id}"),
    )
    .await?;

    let reply = json!({
        "id": id,
        "routeCode": route_code,
        "status": next_status,
        "currentOwnerRole": next_owner,
        "version": next_version
    });
    store_idempotency(&mut tx, &u.login, key, &hash, &reply).await?;
    tx.commit().await?;
    Ok(no_store_json(reply))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_passport_snils_and_inn_blocks() {
        let valid = json!({
            "passport": {
                "series": "45 10",
                "number": "123 456",
                "issuedDate": "2020-05-15",
                "issuedBy": "ГУ МВД России по г. Москве",
                "departmentCode": "770-001"
            },
            "snils": { "number": "123-456-789 01" },
            "inn": { "number": "770123456789" }
        });
        let (norm, filled) = normalize_blocks(&valid, true).ok().unwrap();
        assert_eq!(filled.len(), 3);
        assert_eq!(norm["passport"]["series"], "4510");
        assert_eq!(norm["passport"]["number"], "123456");
        assert_eq!(norm["passport"]["departmentCode"], "770001");
        assert_eq!(norm["snils"]["number"], "12345678901");
        assert_eq!(norm["inn"]["number"], "770123456789");

        // Empty blocks rejected on strict submit.
        assert!(matches!(
            normalize_blocks(&json!({}), true),
            Err(Error(422, _))
        ));

        // Invalid passport series/number/date.
        assert!(matches!(
            normalize_blocks(
                &json!({"passport":{"series":"451","number":"123456","issuedDate":"2020-05-15","issuedBy":"МВД"}}),
                true
            ),
            Err(Error(422, _))
        ));
        assert!(matches!(
            normalize_blocks(
                &json!({"passport":{"series":"4510","number":"12345","issuedDate":"2020-05-15","issuedBy":"МВД"}}),
                true
            ),
            Err(Error(422, _))
        ));
        assert!(matches!(
            normalize_blocks(
                &json!({"passport":{"series":"4510","number":"123456","issuedDate":"1990-12-31","issuedBy":"МВД"}}),
                true
            ),
            Err(Error(422, _))
        ));
        assert!(matches!(
            normalize_blocks(
                &json!({"passport":{"series":"4510","number":"123456","issuedDate":"2020-02-30","issuedBy":"МВД"}}),
                true
            ),
            Err(Error(422, _))
        ));
        assert!(matches!(
            normalize_blocks(
                &json!({"passport":{"series":"4510","number":"123456","issuedDate":"2020-05-15","issuedBy":"  "}}),
                true
            ),
            Err(Error(422, _))
        ));

        // Invalid SNILS (not 11 digits) and INN (not 12 digits).
        assert!(matches!(
            normalize_blocks(&json!({"snils":{"number":"123-456-789"}}), true),
            Err(Error(422, _))
        ));
        assert!(matches!(
            normalize_blocks(&json!({"inn":{"number":"7701234567"}}), true),
            Err(Error(422, _))
        ));
    }

    #[test]
    fn requires_separate_scan_per_filled_block_and_new_scan_for_rejected_block() {
        let filled: BTreeSet<String> = ["passport", "snils", "inn"]
            .into_iter()
            .map(String::from)
            .collect();
        let passport_only: BTreeSet<String> = ["passport".into()].into_iter().collect();
        let empty = BTreeSet::new();

        // Passport scan does NOT satisfy SNILS or INN.
        assert!(matches!(
            verify_block_scans(&filled, &passport_only, &empty, &empty),
            Err(Error(422, _))
        ));

        // All 3 scans present succeeds.
        assert!(verify_block_scans(&filled, &filled, &empty, &empty).is_ok());

        // On resubmit, rejected block requires a NEW scan in new_blocks.
        let rejected_snils: BTreeSet<String> = ["snils".into()].into_iter().collect();
        assert!(matches!(
            verify_block_scans(&filled, &filled, &empty, &rejected_snils),
            Err(Error(422, _))
        ));
        assert!(verify_block_scans(&filled, &filled, &rejected_snils, &rejected_snils).is_ok());
    }

    #[test]
    fn scan_magic_bytes_and_payload_checks() {
        let pdf_b64 = STD64.encode(b"%PDF-1.7 test");
        let good = json!({
            "scans": [{
                "block": "passport",
                "fileName": "passport.pdf",
                "mime": "application/pdf",
                "contentBase64": pdf_b64
            }]
        });
        assert_eq!(parse_scans_payload(&good).ok().unwrap().len(), 1);

        // Mismatched magic bytes rejected.
        let fake_pdf = json!({
            "scans": [{
                "block": "passport",
                "fileName": "passport.pdf",
                "mime": "application/pdf",
                "contentBase64": STD64.encode(b"not a pdf")
            }]
        });
        assert!(matches!(parse_scans_payload(&fake_pdf), Err(Error(422, _))));

        // Unsupported MIME rejected.
        let bad_mime = json!({
            "scans": [{
                "block": "passport",
                "fileName": "passport.exe",
                "mime": "application/octet-stream",
                "contentBase64": pdf_b64
            }]
        });
        assert!(matches!(parse_scans_payload(&bad_mime), Err(Error(422, _))));
    }

    #[test]
    fn forbids_manager_or_hr_self_approval_actions() {
        for act in [
            "manager_approve",
            "manager_return",
            "manager_reject",
            "hr_approve",
            "hr_return",
            "hr_reject",
            "hr_prepare_doc",
            "sign_employer",
            "apply",
        ] {
            assert!(
                matches!(
                    check_no_self_action(act, "mgr01", "mgr01"),
                    Err(Error(403, _))
                ),
                "expected 403 for self action {act}"
            );
            assert!(check_no_self_action(act, "emp01", "mgr01").is_ok());
        }
        assert!(check_no_self_action("sign_employee", "emp01", "emp01").is_ok());
        assert!(check_no_self_action("withdraw", "emp01", "emp01").is_ok());
    }

    #[test]
    fn routes_manager_moves_to_hr_and_employee_moves_by_supervisor() {
        for (op, expected_emp, expected_mgr) in [
            ("transfer_org", "1C", "1P"),
            ("change_job", "2C", "2P"),
            ("add_job", "3C", "3P"),
            ("add_org", "4C", "4P"),
        ] {
            assert_eq!(
                compute_route_code(op, "employee").ok().unwrap(),
                expected_emp
            );
            assert_eq!(
                compute_route_code(op, "manager").ok().unwrap(),
                expected_mgr
            );
        }
        assert!(matches!(
            compute_route_code("dismiss", "employee"),
            Err(Error(422, _))
        ));

        // Manager own request ALWAYS goes straight to hr_processing, even when supervisor exists.
        assert_eq!(
            initial_submit_routing("manager", true),
            ("hr_processing", "hr")
        );
        assert_eq!(
            initial_submit_routing("manager", false),
            ("hr_processing", "hr")
        );

        // Employee request goes to manager_review if supervisor exists, else hr_processing.
        assert_eq!(
            initial_submit_routing("employee", true),
            ("manager_review", "manager")
        );
        assert_eq!(
            initial_submit_routing("employee", false),
            ("hr_processing", "hr")
        );
    }

    #[test]
    fn summary_keeps_source_assignment_for_add_ops_and_ends_for_move_ops() {
        let src = json!({"id": "asg-1", "dept": "Отдел А", "job": "Инженер"});
        let s_add = build_move_summary(
            "add_job",
            "employee",
            true,
            Some(&src),
            &[],
            "org-a",
            "Отдел Б",
            "Аналитик",
            false,
        );
        assert!(s_add["willEnd"].is_null());
        assert_eq!(s_add["willKeep"].as_array().unwrap().len(), 1);
        assert_eq!(s_add["approverRole"], "manager");

        let s_transfer = build_move_summary(
            "transfer_org",
            "manager",
            true,
            Some(&src),
            &[],
            "org-b",
            "Отдел В",
            "Начальник",
            true,
        );
        assert_eq!(s_transfer["willEnd"]["id"], "asg-1");
        assert_eq!(s_transfer["willKeep"].as_array().unwrap().len(), 0);
        assert_eq!(s_transfer["approverRole"], "hr");
        assert_eq!(s_transfer["willAdd"]["isManagerRole"], true);
    }
}
