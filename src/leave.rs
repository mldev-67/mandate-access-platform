use super::*;
use crate::commands::{emit_notice, valid_year};
use axum::http::HeaderValue;
use base64::engine::general_purpose::STANDARD as STD64;
use chrono::Datelike;

const MAX_SCAN_BYTES: usize = 2 * 1024 * 1024;
const MAX_COMMENT_CHARS: usize = 1000;
const SCAN_REQUIRED_MSG: &str =
    "Для больничного и декретного отпуска необходимо прикрепить скан подтверждающего документа";

fn no_store_json(val: V) -> Response {
    let mut res = Json(val).into_response();
    res.headers_mut()
        .insert("cache-control", HeaderValue::from_static("no-store"));
    res
}

fn kind_short_label(kind: &str) -> Option<&'static str> {
    match kind {
        "vacation" => Some("Отпуск"),
        "maternity" => Some("Декрет"),
        "sick" => Some("Больничный"),
        _ => None,
    }
}

fn kind_reason_label(kind: &str) -> &'static str {
    match kind {
        "vacation" => "Отпуск",
        "maternity" => "Декретный отпуск",
        "sick" => "Больничный",
        _ => "Отсутствие",
    }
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

fn opt_comment(v: &V, key: &str) -> Result<Option<String>> {
    match v.get(key) {
        None | Some(V::Null) => Ok(None),
        Some(val) => {
            let s = val.as_str().ok_or_else(invalid)?.trim();
            if s.is_empty() {
                return Ok(None);
            }
            require(
                s.chars().count() <= MAX_COMMENT_CHARS
                    && !s.chars().any(|c| c.is_control() && c != '\n' && c != '\r'),
                Error(422, "Комментарий некорректен или превышает 1000 символов"),
            )?;
            Ok(Some(s.to_owned()))
        }
    }
}

#[derive(Debug)]
struct ParsedScan {
    file_name: String,
    mime: String,
    content: Vec<u8>,
}

fn parse_optional_scan(kind: &str, raw: Option<&V>) -> Result<Option<ParsedScan>> {
    let Some(item) = raw.filter(|x| !x.is_null()) else {
        if matches!(kind, "maternity" | "sick") {
            return Err(Error(422, SCAN_REQUIRED_MSG));
        }
        return Ok(None);
    };
    require(item.is_object(), Error(422, "Некорректный формат скана"))?;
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
    Ok(Some(ParsedScan {
        file_name,
        mime,
        content,
    }))
}

fn can_view_all(u: &User) -> bool {
    !u.via_legal_link && matches!(u.role.as_str(), "hr" | "security" | "audit")
}

pub async fn list(
    State(pool): State<PgPool>,
    Path(org): Path<String>,
    h: HeaderMap,
) -> Result<Response> {
    let mut db = pool.begin().await?;
    let u = user(&mut db, &h, &org, false).await?;
    tenant_or_all(&mut db, &u).await?;
    let all_orgs = u.all_orgs && u.role == "security";
    let see_all = can_view_all(&u);
    let items: Vec<V> = scalar(
        "SELECT jsonb_build_object(
            'id', lr.id,
            'orgId', lr.org,
            'orgCode', o.code,
            'orgTitle', o.title,
            'person', lr.person,
            'personName', e.name,
            'personNumber', e.number,
            'personJob', e.job,
            'personDept', e.dept,
            'kind', lr.kind,
            'startDate', lr.start_date,
            'endDate', lr.end_date,
            'comment', lr.comment,
            'scanName', lr.scan_name,
            'scanMime', lr.scan_mime,
            'scanSize', lr.scan_size,
            'hasScan', (lr.scan_bytes IS NOT NULL),
            'status', lr.status,
            'hrComment', lr.hr_comment,
            'reviewedBy', lr.reviewed_by,
            'reviewedAt', lr.reviewed_at,
            'createdAt', lr.created_at
         )
         FROM leave_request lr
         JOIN org o ON o.id = lr.org
         JOIN employee e ON e.org = lr.org AND e.id = lr.person
         WHERE ($1 OR lr.org = $2)
           AND ($3 OR lr.person = $4)
         ORDER BY
           CASE lr.status WHEN 'pending' THEN 0 ELSE 1 END,
           lr.created_at DESC",
    )
    .bind(all_orgs)
    .bind(&u.org)
    .bind(see_all)
    .bind(&u.person)
    .fetch_all(&mut *db)
    .await?;
    db.commit().await?;
    Ok(no_store_json(json!({ "items": items })))
}

pub async fn create(
    State(pool): State<PgPool>,
    Path(org): Path<String>,
    h: HeaderMap,
    Json(v): Json<V>,
) -> Result<Response> {
    let mut db = pool.begin().await?;
    let u = user(&mut db, &h, &org, true).await?;
    if u.via_legal_link
        || u.all_orgs
        || matches!(u.role.as_str(), "director" | "hr" | "legal")
    {
        return Err(denied());
    }
    let kind = v["kind"].as_str().map(str::trim).unwrap_or_default();
    let short_label = kind_short_label(kind).ok_or(Error(422, "Недопустимый тип отсутствия"))?;

    let start_date = v["startDate"]
        .as_str()
        .map(str::trim)
        .ok_or_else(invalid)?
        .parse::<NaiveDate>()
        .map_err(|_| invalid())?;
    valid_year(start_date.year())?;
    let end_date = v["endDate"]
        .as_str()
        .map(str::trim)
        .ok_or_else(invalid)?
        .parse::<NaiveDate>()
        .map_err(|_| invalid())?;
    valid_year(end_date.year())?;
    require(
        end_date >= start_date,
        Error(422, "Дата окончания не может быть раньше даты начала"),
    )?;

    let comment = opt_comment(&v, "comment")?;
    let scan = parse_optional_scan(kind, v.get("scan"))?;
    let scan_name = scan.as_ref().map(|s| s.file_name.as_str());
    let scan_mime = scan.as_ref().map(|s| s.mime.as_str());
    let scan_bytes = scan.as_ref().map(|s| s.content.as_slice());
    let scan_size = match &scan {
        Some(s) => Some(i32::try_from(s.content.len()).map_err(|_| invalid())?),
        None => None,
    };

    tenant(&mut db, &org).await?;
    let emp_name: String = scalar(
        "SELECT name FROM employee WHERE org=$1 AND id=$2 AND active",
    )
    .bind(&org)
    .bind(&u.person)
    .fetch_optional(&mut *db)
    .await?
    .ok_or_else(missing)?;

    let id: String = scalar(
        "INSERT INTO leave_request(
            org, person, kind, start_date, end_date, comment,
            scan_name, scan_mime, scan_bytes, scan_size, status, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending',$11)
         RETURNING id",
    )
    .bind(&org)
    .bind(&u.person)
    .bind(kind)
    .bind(start_date)
    .bind(end_date)
    .bind(comment.as_deref())
    .bind(scan_name)
    .bind(scan_mime)
    .bind(scan_bytes)
    .bind(scan_size)
    .bind(&u.login)
    .fetch_one(&mut *db)
    .await?;

    audit(&mut db, &org, &u.login, "Запрос на отсутствие", &id).await?;
    let title = format!("Новая заявка: {short_label}");
    let body = format!("{emp_name} · {start_date} — {end_date}");
    emit_notice(
        &mut db,
        &org,
        None,
        Some("hr"),
        &title,
        &body,
        "leave",
        Some("employees"),
        Some(&id),
    )
    .await?;
    db.commit().await?;
    Ok(no_store_json(json!({
        "id": id,
        "status": "pending",
        "message": "Заявка отправлена в отдел кадров"
    })))
}

pub async fn decide(
    State(pool): State<PgPool>,
    Path((org, id)): Path<(String, String)>,
    h: HeaderMap,
    Json(v): Json<V>,
) -> Result<Response> {
    let mut db = pool.begin().await?;
    let u = user(&mut db, &h, &org, true).await?;
    u.allow(&["hr"])?;
    require(!u.all_orgs && !u.via_legal_link, denied())?;

    let decision = v["decision"].as_str().map(str::trim).unwrap_or_default();
    require(
        matches!(decision, "approve" | "reject"),
        Error(422, "Укажите решение: approve или reject"),
    )?;
    let comment = opt_comment(&v, "comment")?;
    if decision == "reject" {
        require(comment.is_some(), Error(422, "Укажите причину отклонения"))?;
    }

    tenant(&mut db, &org).await?;
    let row = q(
        "SELECT person, kind, start_date, end_date, status
         FROM leave_request
         WHERE org=$1 AND id=$2
         FOR UPDATE",
    )
    .bind(&org)
    .bind(&id)
    .fetch_optional(&mut *db)
    .await?
    .ok_or_else(missing)?;

    let person: String = row.get("person");
    let kind: String = row.get("kind");
    let start_date: NaiveDate = row.get("start_date");
    let end_date: NaiveDate = row.get("end_date");
    let status: String = row.get("status");

    require(
        status == "pending",
        Error(409, "Заявка уже рассмотрена"),
    )?;
    require(person != u.person, denied())?;

    let short_label = kind_short_label(&kind).unwrap_or("Отсутствие");
    let (new_status, audit_action, notice_title, notice_body, msg) = if decision == "approve" {
        let base_reason = kind_reason_label(&kind);
        let reason = match &comment {
            Some(c) => format!("{base_reason}: {c}"),
            None => base_reason.to_owned(),
        };
        let upd = q(
            "UPDATE employee
             SET status='suspended', leave_reason=$3, leave_until=$4,
                 can_sign=false, version=version+1
             WHERE org=$1 AND id=$2 AND active",
        )
        .bind(&org)
        .bind(&person)
        .bind(&reason)
        .bind(end_date)
        .execute(&mut *db)
        .await?;
        require(
            upd.rows_affected() == 1,
            Error(409, "Сотрудник не активен в этой компании"),
        )?;
        let body = format!("{short_label} · {start_date} — {end_date} (одобрено)");
        (
            "approved",
            "Заявка на отсутствие одобрена",
            "Заявка на отсутствие одобрена",
            body,
            "Заявка одобрена",
        )
    } else {
        let reason = comment.as_deref().unwrap_or_default();
        let body = format!("{short_label} · {start_date} — {end_date}. Причина: {reason}");
        (
            "rejected",
            "Заявка на отсутствие отклонена",
            "Заявка на отсутствие отклонена",
            body,
            "Заявка отклонена",
        )
    };

    q(
        "UPDATE leave_request
         SET status=$3, hr_comment=$4, reviewed_by=$5, reviewed_at=now()
         WHERE org=$1 AND id=$2",
    )
    .bind(&org)
    .bind(&id)
    .bind(new_status)
    .bind(comment.as_deref())
    .bind(&u.login)
    .execute(&mut *db)
    .await?;

    audit(&mut db, &org, &u.login, audit_action, &id).await?;
    emit_notice(
        &mut db,
        &org,
        Some(&person),
        None,
        notice_title,
        &notice_body,
        "leave",
        Some("me"),
        Some(&id),
    )
    .await?;
    db.commit().await?;
    Ok(no_store_json(json!({
        "id": id,
        "status": new_status,
        "message": msg
    })))
}

pub async fn get_scan(
    State(pool): State<PgPool>,
    Path((org, id)): Path<(String, String)>,
    h: HeaderMap,
) -> Result<Response> {
    let mut db = pool.begin().await?;
    let u = user(&mut db, &h, &org, false).await?;
    tenant_or_all(&mut db, &u).await?;
    let all_orgs = u.all_orgs && u.role == "security";
    let row = q(
        "SELECT org, person, scan_name, scan_mime, scan_bytes
         FROM leave_request
         WHERE ($1 OR org=$2) AND id=$3",
    )
    .bind(all_orgs)
    .bind(&u.org)
    .bind(&id)
    .fetch_optional(&mut *db)
    .await?
    .ok_or_else(missing)?;

    let row_org: String = row.get("org");
    let person: String = row.get("person");
    require(person == u.person || can_view_all(&u), denied())?;

    let scan_bytes: Option<Vec<u8>> = row.get("scan_bytes");
    let content = scan_bytes.ok_or_else(missing)?;
    let scan_name: String = row
        .get::<Option<String>, _>("scan_name")
        .unwrap_or_else(|| "scan.bin".into());
    let scan_mime: String = row
        .get::<Option<String>, _>("scan_mime")
        .unwrap_or_else(|| "application/octet-stream".into());

    audit(
        &mut db,
        &row_org,
        &u.login,
        "Скачивание скана заявки на отсутствие",
        &id,
    )
    .await?;
    db.commit().await?;

    let disp = format!(
        "attachment; filename=\"{}\"",
        sanitize_download_name(&scan_name)
    );
    Ok((
        [
            ("content-type", scan_mime),
            ("content-disposition", disp),
            (
                "content-security-policy",
                "sandbox; default-src 'none'".into(),
            ),
            ("x-content-type-options", "nosniff".into()),
            ("cache-control", "no-store".into()),
        ],
        content,
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verify_magic_checks_pdf_png_jpeg_headers() {
        assert!(verify_magic("application/pdf", b"%PDF-1.7\n"));
        assert!(!verify_magic("application/pdf", b"not a pdf"));
        assert!(verify_magic("image/png", b"\x89PNG\r\n\x1a\nrest"));
        assert!(!verify_magic("image/png", b"\x89PNGbad"));
        assert!(verify_magic("image/jpeg", &[0xFF, 0xD8, 0xFF, 0xE0]));
        assert!(!verify_magic("image/jpeg", &[0xFF, 0xD8]));
    }

    #[test]
    fn scan_is_required_for_maternity_and_sick_but_optional_for_vacation() {
        assert!(parse_optional_scan("vacation", None).ok().unwrap().is_none());
        let null_val = V::Null;
        assert!(
            parse_optional_scan("vacation", Some(&null_val))
                .ok()
                .unwrap()
                .is_none()
        );
        let err_sick = parse_optional_scan("sick", None).unwrap_err();
        assert_eq!(err_sick.0, 422);
        assert_eq!(err_sick.1, SCAN_REQUIRED_MSG);
        let err_mat = parse_optional_scan("maternity", Some(&null_val)).unwrap_err();
        assert_eq!(err_mat.0, 422);
        assert_eq!(err_mat.1, SCAN_REQUIRED_MSG);
    }

    #[test]
    fn parse_scan_rejects_mismatched_magic_and_accepts_valid_pdf() {
        let bad = json!({
            "fileName": "cert.pdf",
            "mime": "application/pdf",
            "contentBase64": STD64.encode(b"plain text")
        });
        assert_eq!(parse_optional_scan("sick", Some(&bad)).unwrap_err().0, 422);

        let good = json!({
            "fileName": "subdir/cert.pdf",
            "mime": "application/pdf",
            "contentBase64": STD64.encode(b"%PDF-1.4\nbody")
        });
        let parsed = parse_optional_scan("sick", Some(&good))
            .ok()
            .unwrap()
            .unwrap();
        assert_eq!(parsed.file_name, "cert.pdf");
        assert_eq!(parsed.mime, "application/pdf");
    }
}
