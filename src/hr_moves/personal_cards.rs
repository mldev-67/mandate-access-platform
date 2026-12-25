use super::*;

const MAX_SCAN_BYTES: usize = 2 * 1024 * 1024;
const PERSONAL_CARD_BLOCKS: [&str; 3] = ["passport", "snils", "inn"];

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

pub(super) fn is_org_hr(u: &User) -> bool {
    !u.via_legal_link && !u.all_orgs && u.home_org == u.org && u.role == "hr"
}

pub(super) fn is_org_employee(u: &User) -> bool {
    !u.via_legal_link && !u.all_orgs && u.home_org == u.org
}

fn digits_only(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_digit()).collect()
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
pub(super) struct ParsedScan {
    block: String,
    file_name: String,
    mime: String,
    content: Vec<u8>,
}

pub(super) fn parse_scans_payload(v: &V) -> Result<Vec<ParsedScan>> {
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

pub(super) fn normalize_blocks(raw: &V, strict: bool) -> Result<(V, BTreeSet<String>)> {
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

pub(super) fn verify_block_scans(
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
