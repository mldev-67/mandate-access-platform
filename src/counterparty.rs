use super::*;

fn can_view(u: &User) -> bool {
    matches!(
        u.role.as_str(),
        "legal" | "security" | "director" | "hr" | "audit"
    )
}

/// Lists counterparty revocation notices (Art. 189 Civil Code) for an organization.
/// Linked lawyers (`via_legal_link`) may ONLY see notices of their explicitly assigned client org.
pub async fn list(
    State(pool): State<PgPool>,
    Path(org): Path<String>,
    h: HeaderMap,
) -> Result<Json<V>> {
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, false).await?;
    require(can_view(&u), denied())?;
    tenant_or_all(&mut tx, &u).await?;

    let items = scalar::<_, V>(
        "SELECT jsonb_build_object(
            'id', n.id,
            'orgId', n.org,
            'orgCode', o.code,
            'orgTitle', o.title,
            'caseId', n.case_id,
            'powerId', n.power_id,
            'orderNo', d.order_no,
            'employeeId', e.id,
            'employeeName', e.name,
            'employeeNumber', e.number,
            'counterpartyId', cp.id,
            'counterpartyName', cp.name,
            'innMasked', cp.inn_masked,
            'contactEmail', cp.contact_email,
            'phone', cp.phone,
            'criticality', cp.criticality,
            'contractRef', cp.contract_ref,
            'status', n.status,
            'channel', n.channel,
            'notifiedBy', n.notified_by,
            'notifiedAt', n.notified_at,
            'evidenceRef', n.evidence_ref,
            'deliveryNote', n.delivery_note,
            'createdAt', n.created_at
         )
         FROM counterparty_notice n
         JOIN org o ON o.id = n.org
         JOIN dismissal d ON d.id = n.case_id AND d.org = n.org
         JOIN employee e ON e.id = d.person AND e.org = d.org
         JOIN counterparty cp ON cp.id = n.counterparty_id AND cp.org = n.org
         WHERE ($1 = 'all' OR n.org = $1)
         ORDER BY (n.status = 'pending') DESC, (cp.criticality = 'high') DESC, n.created_at DESC
         LIMIT 200",
    )
    .bind(&org)
    .fetch_all(&mut *tx)
    .await?;

    let summary: V = scalar(
        "SELECT jsonb_build_object(
            'total', count(*),
            'pending', count(*) FILTER (WHERE n.status = 'pending'),
            'sent', count(*) FILTER (WHERE n.status IN ('sent', 'confirmed')),
            'criticalPending', count(*) FILTER (WHERE n.status = 'pending' AND cp.criticality = 'high')
         )
         FROM counterparty_notice n
         JOIN counterparty cp ON cp.id = n.counterparty_id AND cp.org = n.org
         WHERE ($1 = 'all' OR n.org = $1)",
    )
    .bind(&org)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "items": items, "summary": summary })))
}

/// Sends/records a counterparty notification under Art. 189 Civil Code.
/// Executed strictly by lawyers (`role = 'legal'`, direct or via explicit `legal_client_link`).
/// Uses free local Mailpit for email delivery and simulates SMS locally (no paid gateway).
pub async fn send(
    State(pool): State<PgPool>,
    Path((org, id)): Path<(String, String)>,
    h: HeaderMap,
    Json(body): Json<V>,
) -> Result<Json<V>> {
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, true).await?;
    u.allow(&["legal"])?;
    tenant(&mut tx, &org).await?;

    let channel = body["channel"].as_str().unwrap_or("email").trim();
    require(
        matches!(channel, "email" | "sms" | "edo" | "letter"),
        invalid(),
    )?;

    let raw_ref = body["evidenceRef"].as_str().unwrap_or("").trim();
    if matches!(channel, "edo" | "letter") {
        require(
            (2..=64).contains(&raw_ref.chars().count()) && !raw_ref.chars().any(char::is_control),
            Error(422, "Укажите номер исходящего документа или квитанции ЭДО"),
        )?;
    }

    let row = q(
        "SELECT n.case_id, n.status, cp.name AS cp_name, cp.contact_email, cp.phone,
                cp.contract_ref, e.name AS emp_name, e.number AS emp_number, d.order_no,
                o.title AS org_title
         FROM counterparty_notice n
         JOIN counterparty cp ON cp.id = n.counterparty_id AND cp.org = n.org
         JOIN dismissal d ON d.id = n.case_id AND d.org = n.org
         JOIN employee e ON e.id = d.person AND e.org = d.org
         JOIN org o ON o.id = n.org
         WHERE n.org = $1 AND n.id = $2
         FOR UPDATE OF n",
    )
    .bind(&org)
    .bind(&id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(missing)?;

    let status: String = row.get("status");
    require(
        status == "pending",
        Error(409, "Уведомление этому контрагенту уже обработано"),
    )?;

    let case_id: String = row.get("case_id");
    let cp_name: String = row.get("cp_name");
    let contact_email: Option<String> = row.get("contact_email");
    let phone: Option<String> = row.get("phone");
    let contract_ref: Option<String> = row.get("contract_ref");
    let emp_name: String = row.get("emp_name");
    let emp_number: String = row.get("emp_number");
    let order_no: String = row.get("order_no");
    let org_title: String = row.get("org_title");

    let evidence_ref = if raw_ref.is_empty() {
        format!("ИСХ-189-{}", uid()[..8].to_uppercase())
    } else {
        raw_ref.to_string()
    };

    tx.commit().await?;

    // Free lab email via Mailpit (or simulated SMS — never charges money or hits external gateways).
    let delivery_note = match channel {
        "email" => {
            if let Some(email) = contact_email.as_deref().filter(|s| !s.is_empty()) {
                let text = format!(
                    "Уважаемый партнёр ({cp_name})!\n\n\
                     {org_title} уведомляет об отзыве доверенности и прекращении полномочий представителя \
                     {emp_name} (табельный № {emp_number}) на основании приказа № {order_no} \
                     в соответствии со ст. 189 ГК РФ.\n\
                     Связанный договор: {}.\n\
                     Исходящий №: {evidence_ref}.\n\n\
                     Просим не принимать документы, подписанные указанным лицом от имени организации.\n\
                     [Учебное уведомление портала «Север»]",
                    contract_ref.as_deref().unwrap_or("—")
                );
                let sent = reqwest::Client::new()
                    .post("http://mail:8025/api/v1/send")
                    .timeout(std::time::Duration::from_secs(4))
                    .json(&json!({
                        "From": { "Email": "legal@sever.net", "Name": format!("Юридическая служба · {org_title}") },
                        "To": [{ "Email": email }],
                        "Subject": format!("Отзыв доверенности ({evidence_ref}) · ст. 189 ГК РФ"),
                        "Text": text,
                        "Headers": { "X-Notice-ID": id, "X-Evidence-Ref": evidence_ref }
                    }))
                    .send()
                    .await;
                if sent.is_ok_and(|r| r.status().is_success()) {
                    "Доставлено в Mailpit (учебная почта)".to_string()
                } else {
                    "Зафиксировано исходящее (Mailpit временно недоступен)".to_string()
                }
            } else {
                "Зафиксировано исходящее (e-mail контрагента не указан)".to_string()
            }
        }
        "sms" => {
            let masked = phone
                .as_deref()
                .map(|p| {
                    let chars: Vec<char> = p.chars().collect();
                    if chars.len() >= 4 {
                        let tail: String = chars[chars.len() - 4..].iter().collect();
                        format!("••••{tail}")
                    } else {
                        "••••".into()
                    }
                })
                .unwrap_or_else(|| "номер не указан".into());
            format!("Учебное SMS на {masked} (имитация, бесплатно)")
        }
        "edo" => format!("Отправлено через ЭДО · № {evidence_ref}"),
        _ => format!("Официальное письмо · № {evidence_ref}"),
    };

    let mut tx = pool.begin().await?;
    tenant(&mut tx, &org).await?;
    q("UPDATE counterparty_notice
         SET status='sent', channel=$3, notified_by=$4, notified_at=now(),
             evidence_ref=$5, delivery_note=$6
         WHERE org=$1 AND id=$2 AND status='pending'")
    .bind(&org)
    .bind(&id)
    .bind(channel)
    .bind(&u.login)
    .bind(&evidence_ref)
    .bind(&delivery_note)
    .execute(&mut *tx)
    .await?;

    // If all linked counterparties for this dismissal are handled, close the lawyer task.
    let remaining: i64 = scalar(
        "SELECT count(*) FROM counterparty_notice
         WHERE org=$1 AND case_id=$2 AND status='pending'",
    )
    .bind(&org)
    .bind(&case_id)
    .fetch_one(&mut *tx)
    .await?;
    if remaining == 0 {
        q("UPDATE task SET closed=now()
           WHERE org=$1 AND case_id=$2 AND kind='notify_counterparty' AND closed IS NULL")
        .bind(&org)
        .bind(&case_id)
        .execute(&mut *tx)
        .await?;
    }

    audit(
        &mut tx,
        &org,
        &u.login,
        "Уведомление контрагенту (ст. 189 ГК РФ)",
        &format!("{cp_name} · {evidence_ref}"),
    )
    .await?;
    tx.commit().await?;

    Ok(Json(json!({
        "ok": true,
        "id": id,
        "status": "sent",
        "channel": channel,
        "evidenceRef": evidence_ref,
        "deliveryNote": delivery_note,
        "remaining": remaining
    })))
}

/// Closes an RPA / API-key / auto-signing verification task after dismissal.
pub async fn complete_rpa(
    State(pool): State<PgPool>,
    Path((org, task_id)): Path<(String, String)>,
    h: HeaderMap,
    Json(body): Json<V>,
) -> Result<Json<V>> {
    let mut tx = pool.begin().await?;
    let u = user(&mut tx, &h, &org, true).await?;
    require(!u.via_legal_link, denied())?;
    u.allow(&["security", "sysadmin", "it"])?;
    tenant(&mut tx, &org).await?;

    let note = body["note"]
        .as_str()
        .unwrap_or("RPA и API-ключи проверены и отключены")
        .trim();
    let res = q("UPDATE task SET closed=now()
         WHERE org=$1 AND id=$2 AND kind='revoke_automation' AND closed IS NULL")
    .bind(&org)
    .bind(&task_id)
    .execute(&mut *tx)
    .await?;
    require(res.rows_affected() == 1, missing())?;

    audit(
        &mut tx,
        &org,
        &u.login,
        "Отключены RPA / API-ключи сотрудника",
        &format!("{task_id} · {}", note.chars().take(60).collect::<String>()),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "id": task_id })))
}
