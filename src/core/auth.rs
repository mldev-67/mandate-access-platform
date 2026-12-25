use super::*;
const BASE: &str = "https://login.sever.net/realms/sever/protocol/openid-connect";
const INTERNAL: &str = "http://keycloak:8080/realms/sever/protocol/openid-connect";
fn app(h: &HeaderMap) -> Result<&'static str> {
    match header(h, "host") {
        "portal.sever.net" => Ok("portal"),
        "office.sever.net" => Ok("office"),
        _ => Err(denied()),
    }
}
fn origin(h: &HeaderMap) -> Result<()> {
    require(
        header(h, "origin") == format!("https://{}.sever.net", app(h)?),
        denied(),
    )
}
fn cookie<'a>(h: &'a HeaderMap, key: &str) -> &'a str {
    header(h, "cookie")
        .split(';')
        .filter_map(|s| s.trim().split_once('='))
        .find(|(k, _)| *k == key)
        .map(|(_, v)| v)
        .unwrap_or_default()
}
fn set(mut response: Response, key: &str, value: &str, age: u32) -> Response {
    let raw = format!("{key}={value}; Path=/; Max-Age={age}; Secure; HttpOnly; SameSite=Lax");
    match axum::http::HeaderValue::from_str(&raw) {
        Ok(hv) => {
            response.headers_mut().append("set-cookie", hv);
        }
        Err(err) => {
            eprintln!("auth: invalid set-cookie header for {key}: {err}");
        }
    }
    response
}
fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}
fn gateway(h: &HeaderMap) -> Result<()> {
    let token = std::env::var("GW_TOKEN")
        .ok()
        .filter(|s| !s.is_empty())
        .ok_or_else(denied)?;
    let expected = format!("Bearer {token}");
    require(
        ct_eq(header(h, "authorization").as_bytes(), expected.as_bytes()),
        denied(),
    )
}
pub async fn peers(State(db): State<PgPool>, h: HeaderMap) -> Result<String> {
    gateway(&h)?;
    let mut out = String::new();
    for (pubkey, ip) in sqlx::query_as::<_, (String, String)>(
        "SELECT pub,ip FROM device d WHERE revoked IS NULL AND NOT reserve
          AND EXISTS(SELECT FROM employed e WHERE e.login=d.login)",
    )
    .fetch_all(&db)
    .await?
    {
        out.push_str(&format!(
            "[Peer]\nPublicKey = {pubkey}\nAllowedIPs = {ip}/32\n"
        ));
    }
    Ok(out)
}
pub async fn ack(State(db): State<PgPool>, h: HeaderMap, body: String) -> Result<()> {
    gateway(&h)?;
    let keys = body.lines().collect::<Vec<_>>();
    q("update device set confirmed=(pub=any($1)),checked=now()")
        .bind(keys)
        .execute(&db)
        .await?;
    Ok(())
}
// A single corporate session can reach multiple employers. Log each active
// appointment in its own company without including cookies or token values.
async fn audit_session(
    db: &mut PgConnection,
    login: &str,
    action: &str,
    client: &str,
) -> Result<()> {
    let source = match client {
        "portal" => "Портал",
        "office" => "Документы",
        _ => return Err(denied()),
    };
    q("INSERT INTO security_log.audit(org, actor, action, object)
       SELECT org, login, $2, $3 FROM employed WHERE login=$1")
    .bind(login)
    .bind(action)
    .bind(source)
    .execute(db)
    .await?;
    Ok(())
}

const STEP_UP_WINDOW_SECS: i64 = 300;

pub async fn start(State(db): State<PgPool>, h: HeaderMap) -> Result<Response> {
    let app = app(&h)?;
    let state = uid();
    let verifier = format!("{}{}", uid(), uid());
    let profile: String = scalar("select profile from authorized_device where ip=$1")
        .bind(header(&h, "x-device"))
        .fetch_one(&db)
        .await?;
    q("insert into challenge(state,profile,verifier,app,purpose) values($1,$2,$3,$4,'login')")
        .bind(&state)
        .bind(profile)
        .bind(&verifier)
        .bind(app)
        .execute(&db)
        .await?;
    let url = format!(
        "{BASE}/auth?client_id={app}&redirect_uri=https://{app}.sever.net/auth/callback&response_type=code&scope=openid%20profile&state={state}&code_challenge={}&code_challenge_method=S256",
        digest(&verifier)
    );
    Ok(set(
        Redirect::to(&url).into_response(),
        "__Host-state",
        &state,
        600,
    ))
}

pub async fn step_up_start(State(db): State<PgPool>, h: HeaderMap) -> Result<Response> {
    let app = app(&h)?;
    let mut conn = db.acquire().await?;
    let (_login, _csrf) = session(&mut conn, &h, false).await?;
    let token_hash = digest(cookie(&h, "__Host-sever"));
    let profile: String = scalar("select profile from authorized_device where ip=$1")
        .bind(header(&h, "x-device"))
        .fetch_one(&mut *conn)
        .await?;
    let state = uid();
    let verifier = format!("{}{}", uid(), uid());
    q("insert into challenge(state,profile,verifier,app,purpose,session_token) values($1,$2,$3,$4,'step_up',$5)")
        .bind(&state)
        .bind(profile)
        .bind(&verifier)
        .bind(app)
        .bind(token_hash)
        .execute(&mut *conn)
        .await?;
    let url = format!(
        "{BASE}/auth?client_id={app}&redirect_uri=https://{app}.sever.net/auth/callback&response_type=code&scope=openid%20profile&prompt=login&max_age=0&state={state}&code_challenge={}&code_challenge_method=S256",
        digest(&verifier)
    );
    Ok(set(
        Redirect::to(&url).into_response(),
        "__Host-state",
        &state,
        600,
    ))
}

fn auth_error_page(status: u16, title: &str, message: &str) -> Response {
    let html = format!(
        r#"<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Север · {title}</title><style>body{{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#edf3fa;color:#152034}}.card{{max-width:440px;width:100%;background:#fff;border:1px solid #cbd5e1;border-radius:16px;padding:28px;box-shadow:0 8px 30px rgba(14,57,112,.08)}}h1{{margin:0 0 10px;font-size:20px}}p{{margin:0 0 20px;line-height:1.5;color:#506077;font-size:14.5px}}a{{display:inline-flex;align-items:center;justify-content:center;padding:10px 18px;border-radius:10px;background:#095ec8;color:#fff;text-decoration:none;font-weight:700;font-size:14px}}</style></head><body><div class="card"><h1>{title}</h1><p>{message}</p><a href="/auth/login">Войти снова</a></div></body></html>"#
    );
    (
        axum::http::StatusCode::from_u16(status).unwrap_or(axum::http::StatusCode::FORBIDDEN),
        [(axum::http::header::CONTENT_TYPE, "text/html; charset=utf-8")],
        html,
    )
        .into_response()
}

pub async fn finish(
    State(db): State<PgPool>,
    h: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> Result<Response> {
    let app = app(&h)?;
    let Some(state) = params.get("state") else {
        return Ok(Redirect::to("/auth/login").into_response());
    };
    if state != cookie(&h, "__Host-state") {
        return Ok(Redirect::to("/auth/login").into_response());
    }
    let Some((verifier, profile, subject, purpose, session_token)) =
        sqlx::query_as::<_, (String, String, String, String, Option<String>)>(
            "delete from challenge c using authorized_device d, account a
          where c.profile=d.profile and d.login=a.login and d.ip=$1 and d.revoked is null
            and c.state=$2 and c.app=$3 and c.created>now()-interval '10 minutes'
          returning c.verifier,d.profile,a.subject,c.purpose,c.session_token",
        )
        .bind(header(&h, "x-device"))
        .bind(state)
        .bind(app)
        .fetch_optional(&db)
        .await?
    else {
        return Ok(Redirect::to("/auth/login").into_response());
    };
    let client = crate::http_client();
    let response = client
        .post(format!("{INTERNAL}/token"))
        .timeout(std::time::Duration::from_secs(8))
        .header("X-Forwarded-Proto", "https")
        .form(&[
            ("client_id", app),
            ("code", params.get("code").ok_or_else(denied)?),
            (
                "redirect_uri",
                &format!("https://{app}.sever.net/auth/callback"),
            ),
            ("grant_type", "authorization_code"),
            ("code_verifier", &verifier),
        ])
        .send()
        .await?;
    require(response.status().is_success(), denied())?;
    let payload = response.json::<V>().await?;
    let info_resp = client
        .get(format!("{INTERNAL}/userinfo"))
        .timeout(std::time::Duration::from_secs(8))
        .header("X-Forwarded-Proto", "https")
        .bearer_auth(payload["access_token"].as_str().ok_or_else(denied)?)
        .send()
        .await?;
    require(info_resp.status().is_success(), denied())?;
    let info = info_resp.json::<V>().await?;
    if info["sub"] != subject {
        return Ok(auth_error_page(
            403,
            "Неверная учётная запись",
            "Войдите под учётной записью владельца активного VPN-профиля. Закройте окно входа и попробуйте снова.",
        ));
    }
    // The device or the last employment may have been revoked during the OIDC exchange.
    let mut tx = db.begin().await?;
    let login: String = scalar("SELECT d.login FROM device d JOIN authorized_device a USING(profile) WHERE d.profile=$1 AND d.revoked IS NULL FOR UPDATE OF d")
        .bind(&profile)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(denied)?;
    if purpose == "step_up" {
        let tok = session_token.ok_or_else(denied)?;
        let updated = q(
            "update session set confirmed_at=now(),seen=now() where token=$1 and profile=$2 and app=$3 returning token",
        )
        .bind(&tok)
        .bind(&profile)
        .bind(app)
        .fetch_optional(&mut *tx)
        .await?;
        require(updated.is_some(), denied())?;
        audit_session(&mut tx, &login, "Повторное подтверждение входа", app).await?;
        tx.commit().await?;
        return Ok(Redirect::to("/").into_response());
    }
    let token = uid();
    q("insert into session(token,profile,app,csrf,confirmed_at) values($1,$2,$3,$4,now())")
        .bind(digest(&token))
        .bind(profile)
        .bind(app)
        .bind(uid())
        .execute(&mut *tx)
        .await?;
    audit_session(&mut tx, &login, "Вход в систему", app).await?;
    tx.commit().await?;
    Ok(set(
        Redirect::to("/").into_response(),
        "__Host-sever",
        &token,
        28800,
    ))
}

pub async fn session(
    db: &mut PgConnection,
    h: &HeaderMap,
    write: bool,
) -> Result<(String, String)> {
    // Privileged roles (director, security, hr) expire after 10 minutes idle; others after 30 minutes.
    let token_hash = digest(cookie(h, "__Host-sever"));
    let (login, csrf, stale): (String, String, bool) = sqlx::query_as(
        "SELECT d.login, s.csrf, (s.seen < now() - interval '60 seconds') AS stale
           FROM session s
           JOIN authorized_device d ON d.profile = s.profile
          WHERE s.token = $1 AND d.ip = $2 AND d.revoked IS NULL
            AND s.app = $3 AND s.issued > now() - interval '8 hours'
            AND s.seen > now() - CASE WHEN EXISTS(
                SELECT FROM employed e WHERE e.login = d.login AND e.role IN ('director','security','hr')
            ) THEN interval '10 minutes' ELSE interval '30 minutes' END",
    )
    .bind(&token_hash)
    .bind(header(h, "x-device"))
    .bind(app(h)?)
    .fetch_optional(&mut *db)
    .await?
    .ok_or(Error(401, "Войдите через Север ID"))?;
    if stale {
        q("UPDATE session SET seen = now() WHERE token = $1 AND seen < now() - interval '60 seconds'")
            .bind(&token_hash)
            .execute(&mut *db)
            .await?;
    }
    if write {
        origin(h)?;
        require(
            ct_eq(header(h, "x-csrf-token").as_bytes(), csrf.as_bytes()),
            denied(),
        )?;
    }
    Ok((login, csrf))
}

pub async fn step_up_fresh(db: &mut PgConnection, h: &HeaderMap) -> Result<i64> {
    let elapsed: Option<i64> = scalar(
        "SELECT greatest(0, extract(epoch from now()-confirmed_at))::bigint
           FROM session WHERE token=$1",
    )
    .bind(digest(cookie(h, "__Host-sever")))
    .fetch_optional(db)
    .await?;
    Ok(elapsed
        .map(|s| (STEP_UP_WINDOW_SECS - s).max(0))
        .unwrap_or(0))
}

pub async fn me(State(db): State<PgPool>, h: HeaderMap) -> Result<Json<V>> {
    let mut conn = db.acquire().await?;
    let (login, csrf) = session(&mut conn, &h, false).await?;
    let remaining = step_up_fresh(&mut conn, &h).await?;
    let sec_home: Option<(String, String, String, String)> = sqlx::query_as(
        "SELECT e.org, e.id, e.name, o.dataset
         FROM employed e JOIN org o ON o.id=e.org
         WHERE e.login=$1 AND e.role='security'
         ORDER BY e.org LIMIT 1",
    )
    .bind(&login)
    .fetch_optional(&mut *conn)
    .await?;
    let orgs = if let Some((home_org, sec_person, sec_name, sec_dataset)) = sec_home {
        let mut list = vec![json!({
            "id": "all",
            "code": "ВСЕ",
            "title": "Все компании",
            "city": "Холдинг",
            "hq": "Холдинг",
            "name": sec_name,
            "person": sec_person,
            "role": "security",
            "access": "security_all",
            "homeOrg": home_org,
            "dataset": sec_dataset
        })];
        let all = scalar::<_, V>(
            "SELECT jsonb_build_object(
                'id', o.id, 'code', o.code, 'title', o.title, 'city', o.city, 'hq', o.hq,
                'name', $2, 'person', $3, 'role', 'security',
                'access', CASE WHEN o.id=$4 THEN 'employment' ELSE 'security_holding' END,
                'homeOrg', $4, 'dataset', o.dataset
             )
             FROM org o
             ORDER BY (o.id = $4) DESC, o.code NULLS LAST, o.title",
        )
        .bind(&login)
        .bind(&sec_name)
        .bind(&sec_person)
        .bind(&home_org)
        .fetch_all(&mut *conn)
        .await?;
        list.extend(all);
        list
    } else {
        scalar::<_, V>(
            "SELECT item FROM (
                SELECT 0 AS sort_k, o.id AS sort_id,
                       jsonb_build_object(
                           'id',o.id,'code',o.code,'title',o.title,'city',o.city,'hq',o.hq,
                           'name',e.name,'person',e.id,'role',e.role,
                           'access','employment','dataset',o.dataset
                       ) AS item
                FROM org o JOIN employed e ON o.id=e.org WHERE e.login=$1
                UNION ALL
                SELECT 1 AS sort_k, o.id AS sort_id,
                       jsonb_build_object(
                           'id',o.id,'code',o.code,'title',o.title,'city',o.city,'hq',o.hq,
                           'name',e.name,'person',e.id,'role','legal',
                           'access','legal_client','legalOrg',e.org,'legalDept',e.dept,
                           'legalBasis',l.basis,'dataset',o.dataset
                       ) AS item
                FROM employed e
                JOIN legal_client_link l
                  ON l.enabled AND l.legal_org=e.org AND l.legal_department=e.dept
                JOIN org o ON o.id=l.org
                WHERE e.login=$1 AND e.role='legal' AND l.org<>e.org
                  AND NOT EXISTS(SELECT FROM employed own WHERE own.login=$1 AND own.org=l.org)
             ) list ORDER BY sort_k, sort_id",
        )
        .bind(&login)
        .fetch_all(&mut *conn)
        .await?
    };
    Ok(Json(json!({
        "login": login,
        "csrf": csrf,
        "stepUpFresh": remaining > 0,
        "stepUpRemainingSec": remaining,
        "orgs": orgs
    })))
}
pub async fn logout(State(db): State<PgPool>, h: HeaderMap) -> Result<Response> {
    let mut tx = db.begin().await?;
    let (login, _) = session(&mut tx, &h, true).await?;
    q("delete from session where profile in(select profile from device where login=$1)")
        .bind(&login)
        .execute(&mut *tx)
        .await?;
    let app = app(&h)?;
    audit_session(&mut tx, &login, "Выход из системы", app).await?;
    tx.commit().await?;
    Ok(set(Json(json!({"url":format!("{BASE}/logout?client_id={app}&post_logout_redirect_uri=https://{app}.sever.net/")})).into_response(),"__Host-sever","",0))
}
