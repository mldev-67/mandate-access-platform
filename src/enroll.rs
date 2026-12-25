use super::*;
use base64::engine::general_purpose::STANDARD as STD64;

const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const RATE_MAX_ATTEMPTS: i32 = 10;

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

fn enforce_attempt_limit(attempts: i32) -> Result<()> {
    if attempts > RATE_MAX_ATTEMPTS {
        return Err(Error(
            429,
            "Слишком много попыток активации. Подождите минуту",
        ));
    }
    Ok(())
}

async fn rate_limit(db: &mut PgConnection, key: &str) -> Result<()> {
    let key_hash = sha256_hex(key.trim().as_bytes());
    let attempts: i32 = scalar(
        "INSERT INTO enroll_rate_limit(key, attempts, window_start)
         VALUES ($1, 1, now())
         ON CONFLICT (key) DO UPDATE
           SET attempts = CASE
                 WHEN now() - enroll_rate_limit.window_start >= interval '60 seconds' THEN 1
                 ELSE enroll_rate_limit.attempts + 1
               END,
               window_start = CASE
                 WHEN now() - enroll_rate_limit.window_start >= interval '60 seconds' THEN now()
                 ELSE enroll_rate_limit.window_start
               END
         RETURNING attempts",
    )
    .bind(&key_hash)
    .fetch_one(&mut *db)
    .await?;

    if attempts == 1 {
        q("DELETE FROM enroll_rate_limit WHERE now() - window_start > interval '10 minutes'")
            .execute(&mut *db)
            .await?;
    }

    enforce_attempt_limit(attempts)
}

fn generate_code() -> String {
    let u1 = Uuid::new_v4();
    let u2 = Uuid::new_v4();
    let mut bytes = [0u8; 32];
    bytes[..16].copy_from_slice(u1.as_bytes());
    bytes[16..].copy_from_slice(u2.as_bytes());
    let digest = Sha256::digest(bytes);
    let mut chars = String::with_capacity(23);
    chars.push_str("SVR-");
    for (i, b) in digest.iter().take(16).enumerate() {
        if i > 0 && i % 4 == 0 {
            chars.push('-');
        }
        chars.push(ALPHABET[(*b as usize) % ALPHABET.len()] as char);
    }
    chars
}

fn hash_code(raw: &str) -> Result<String> {
    let normalized: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    if normalized.len() < 12 || normalized.len() > 32 {
        return Err(Error(422, "Проверьте формат кода активации"));
    }
    Ok(sha256_hex(normalized.as_bytes()))
}

fn validate_wg_pubkey(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    let decoded = STD64
        .decode(trimmed)
        .map_err(|_| Error(422, "Неверный формат публичного ключа WireGuard"))?;
    if decoded.len() != 32 || decoded.iter().all(|&b| b == 0) {
        return Err(Error(
            422,
            "Публичный ключ WireGuard должен быть длиной 32 байта",
        ));
    }
    Ok(STD64.encode(decoded))
}

fn clean_label(raw: &str) -> String {
    let s: String = raw
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(80)
        .collect();
    if s.is_empty() {
        "Рабочее устройство".into()
    } else {
        s
    }
}

fn server_vpn_meta() -> Result<(String, String, Option<String>)> {
    let pubkey = std::env::var("VPN_SERVER_PUBKEY")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            std::fs::read_to_string("/keys/public")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        })
        .ok_or(Error(503, "Сервер выдачи VPN-ключей не настроен"))?;
    let pubkey = validate_wg_pubkey(&pubkey)?;

    let endpoint = std::env::var("VPN_ENDPOINT")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "127.0.0.1:51828".into());

    let ca_path = std::env::var("CA_CERT_PATH").unwrap_or_else(|_| "/tls/ca.crt".into());
    let ca_cert = std::fs::read_to_string(ca_path)
        .ok()
        .filter(|s| s.contains("BEGIN CERTIFICATE"));

    Ok((pubkey, endpoint, ca_cert))
}

/// Lists one-time VPN invite codes for the current organization (never plaintext codes).
pub async fn list(
    State(db): State<PgPool>,
    Path(org): Path<String>,
    h: HeaderMap,
) -> Result<Json<V>> {
    let mut tx = db.begin().await?;
    let u = user(&mut tx, &h, &org, false).await?;
    require(!u.via_legal_link, denied())?;
    u.allow(&["security", "sysadmin", "hr"])?;
    tenant_or_all(&mut tx, &u).await?;

    let rows = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id', i.id,
            'orgId', i.org,
            'orgCode', o.code,
            'orgTitle', o.title,
            'login', i.login,
            'employeeName', e.name,
            'label', i.label,
            'createdBy', i.created_by,
            'createdAt', i.created_at,
            'expiresAt', i.expires_at,
            'usedAt', i.used_at,
            'revokedAt', i.revoked_at,
            'deviceProfile', i.device_profile,
            'status', CASE
                WHEN i.revoked_at IS NOT NULL THEN 'revoked'
                WHEN i.used_at IS NOT NULL THEN 'used'
                WHEN i.expires_at <= now() THEN 'expired'
                ELSE 'active'
            END
         )
         FROM vpn_invite i
         JOIN org o ON o.id = i.org
         LEFT JOIN employee e ON e.org = i.org AND e.login = i.login
         WHERE ($1 = 'all' OR i.org = $1)
         ORDER BY i.created_at DESC
         LIMIT 100",
    )
    .bind(&org)
    .fetch_all(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "items": rows })))
}

/// Issues a single-use VPN activation code scoped to an active employee login in `org`.
/// The plaintext code is returned ONCE and stored only as SHA-256 hash.
pub async fn create(
    State(db): State<PgPool>,
    Path(org): Path<String>,
    h: HeaderMap,
    Json(body): Json<V>,
) -> Result<Json<V>> {
    let mut tx = db.begin().await?;
    let u = user(&mut tx, &h, &org, true).await?;
    require(!u.via_legal_link, denied())?;
    u.allow(&["security", "sysadmin", "hr"])?;
    tenant(&mut tx, &org).await?;

    let target_login = body["login"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(invalid)?;
    let label = clean_label(body["label"].as_str().unwrap_or("Рабочее устройство"));
    let ttl_hours = body["ttlHours"].as_i64().unwrap_or(24).clamp(1, 168);

    let exists: bool = scalar("SELECT EXISTS(SELECT 1 FROM employed WHERE org=$1 AND login=$2)")
        .bind(&org)
        .bind(target_login)
        .fetch_one(&mut *tx)
        .await?;
    if !exists {
        return Err(Error(
            422,
            "У сотрудника нет активной учётной записи в этой компании",
        ));
    }

    let code = generate_code();
    let code_hash = hash_code(&code)?;
    let expires_at = Utc::now() + chrono::Duration::hours(ttl_hours);

    let id: String = scalar(
        "INSERT INTO vpn_invite(org, login, code_hash, label, created_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id",
    )
    .bind(&org)
    .bind(target_login)
    .bind(&code_hash)
    .bind(&label)
    .bind(&u.login)
    .bind(expires_at)
    .fetch_one(&mut *tx)
    .await?;

    audit(
        &mut tx,
        &org,
        &u.login,
        "Создан код активации VPN",
        &format!("{target_login} ({label})"),
    )
    .await?;
    tx.commit().await?;

    Ok(Json(json!({
        "id": id,
        "code": code,
        "login": target_login,
        "label": label,
        "expiresAt": expires_at,
        "ttlHours": ttl_hours
    })))
}

/// Revokes an unused invite code.
pub async fn revoke(
    State(db): State<PgPool>,
    Path((org, id)): Path<(String, String)>,
    h: HeaderMap,
) -> Result<Json<V>> {
    let mut tx = db.begin().await?;
    let u = user(&mut tx, &h, &org, true).await?;
    require(!u.via_legal_link, denied())?;
    u.allow(&["security", "sysadmin", "hr"])?;
    tenant(&mut tx, &org).await?;

    let target: Option<String> = scalar(
        "UPDATE vpn_invite
         SET revoked_at = now()
         WHERE org = $1 AND id = $2 AND used_at IS NULL AND revoked_at IS NULL
         RETURNING login",
    )
    .bind(&org)
    .bind(&id)
    .fetch_optional(&mut *tx)
    .await?;
    let target = target.ok_or_else(missing)?;

    audit(
        &mut tx,
        &org,
        &u.login,
        "Отозван код активации VPN",
        &target,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "id": id })))
}

/// Zero-knowledge VPN enrollment endpoint.
/// The client generates its WireGuard keypair locally and submits ONLY the public key
/// along with a single-use activation code. Private keys never leave the device.
pub async fn redeem(
    State(db): State<PgPool>,
    h: HeaderMap,
    Json(body): Json<V>,
) -> Result<Json<V>> {
    let client_ip = header(&h, "x-forwarded-for")
        .split(',')
        .next()
        .unwrap_or("unknown")
        .trim();
    let mut conn = db.acquire().await?;
    rate_limit(&mut conn, client_ip).await?;
    drop(conn);

    let code_hash = hash_code(body["code"].as_str().unwrap_or_default())?;
    let pubkey = validate_wg_pubkey(body["publicKey"].as_str().unwrap_or_default())?;
    let label = clean_label(body["deviceName"].as_str().unwrap_or(""));

    let (server_pubkey, endpoint, ca_cert_pem) = server_vpn_meta()?;

    let res = scalar::<_, Option<V>>("SELECT public.consume_vpn_invite($1, $2, $3)")
        .bind(&code_hash)
        .bind(&pubkey)
        .bind(&label)
        .fetch_one(&db)
        .await;

    let enrolled = match res {
        Ok(Some(val)) => val,
        Ok(None) => {
            return Err(Error(
                403,
                "Код активации недействителен, уже использован или истёк",
            ));
        }
        Err(sqlx::Error::Database(e)) => match e.message() {
            m if m.contains("EMPLOYER_INACTIVE") => {
                return Err(Error(403, "Сотрудник неактивен или уволен"));
            }
            m if m.contains("PUBKEY_EXISTS") => {
                return Err(Error(409, "Этот публичный ключ уже зарегистрирован"));
            }
            m if m.contains("POOL_EXHAUSTED") => {
                return Err(Error(503, "Свободные VPN-адреса закончились"));
            }
            _ => return Err(sqlx::Error::Database(e).into()),
        },
        Err(e) => return Err(e.into()),
    };

    let ip = enrolled["ip"].as_str().unwrap_or_default();
    Ok(Json(json!({
        "profile": enrolled["profile"],
        "login": enrolled["login"],
        "org": enrolled["org"],
        "label": enrolled["label"],
        "ip": ip,
        "address": format!("{ip}/32"),
        "dns": "10.77.0.1",
        "allowedIps": "10.77.0.1/32",
        "endpoint": endpoint,
        "serverPublicKey": server_pubkey,
        "caCertPem": ca_cert_pem,
        "portalUrl": "https://portal.sever.net/"
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_roundtrip_and_normalization() {
        let code = generate_code();
        assert!(code.starts_with("SVR-"));
        assert_eq!(code.len(), 23);
        let h1 = hash_code(&code).ok().unwrap();
        let h2 = hash_code(&code.to_lowercase().replace('-', " "))
            .ok()
            .unwrap();
        assert_eq!(h1, h2);
        assert_eq!(h1.len(), 64);
    }

    #[test]
    fn pubkey_validation() {
        let valid = STD64.encode([7u8; 32]);
        assert_eq!(validate_wg_pubkey(&valid).ok().unwrap(), valid);
        assert!(validate_wg_pubkey(&STD64.encode([0u8; 32])).is_err());
        assert!(validate_wg_pubkey("not-a-key").is_err());
        assert!(validate_wg_pubkey(&STD64.encode([1u8; 16])).is_err());
    }

    #[test]
    fn rate_limit_boundary() {
        assert!(enforce_attempt_limit(1).is_ok());
        assert!(enforce_attempt_limit(RATE_MAX_ATTEMPTS).is_ok());
        assert!(matches!(
            enforce_attempt_limit(RATE_MAX_ATTEMPTS + 1),
            Err(Error(429, _))
        ));
    }
}
