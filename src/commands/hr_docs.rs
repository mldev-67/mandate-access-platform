use super::*;

pub(super) async fn handle_hr_docs(
    db: &mut PgConnection,
    u: &User,
    path: &[&str],
    v: &V,
) -> Result<Outcome> {
    let org = &u.org;
    let actor = &u.login;
    match path {
        ["hr-documents"] => {
            require(!u.via_legal_link, denied())?;
            let category = field(v, "category")?;
            require(
                matches!(
                    category,
                    "hire_scan"
                        | "employment_contract"
                        | "pd_change"
                        | "dismissal_order"
                        | "unit_disband_order"
                        | "order"
                        | "other"
                ),
                invalid(),
            )?;
            let target_person: Option<String> = if u.role == "hr" {
                opt_field(v, "person")?.map(str::to_owned)
            } else {
                require(category == "hire_scan", denied())?;
                Some(u.person.clone())
            };
            if let Some(ref p) = target_person {
                require(
                    scalar::<_, bool>("SELECT EXISTS(SELECT FROM employee WHERE org=$1 AND id=$2)")
                        .bind(org)
                        .bind(p)
                        .fetch_one(&mut *db)
                        .await?,
                    missing(),
                )?;
            }
            let title = field(v, "title")?;
            let doc_number = opt_field(v, "docNumber")?;
            let file_name = opt_field(v, "fileName")?;
            let storage_location = opt_field(v, "storageLocation")?;
            let note = opt_field(v, "note")?;
            let id: String = scalar(
                "INSERT INTO hr_document(org,person,category,title,doc_number,file_name,storage_location,status,note,created_by)
                 VALUES($1,$2,$3,$4,$5,$6,$7,'draft',$8,$9) RETURNING id",
            )
            .bind(org)
            .bind(&target_person)
            .bind(category)
            .bind(title)
            .bind(doc_number)
            .bind(file_name)
            .bind(storage_location)
            .bind(note)
            .bind(actor)
            .fetch_one(&mut *db)
            .await?;
            if u.role != "hr" {
                emit_notice(
                    db,
                    org,
                    None,
                    Some("hr"),
                    "Загружен скан документа при приёме",
                    title,
                    "hr_document",
                    Some("hrdocs"),
                    Some(&id),
                )
                .await?;
            } else if let Some(ref p) = target_person
                && category == "employment_contract"
            {
                emit_notice(
                    db,
                    org,
                    Some(p),
                    None,
                    "Трудовой договор направлен на подпись",
                    title,
                    "hr_document",
                    Some("hrdocs"),
                    Some(&id),
                )
                .await?;
            }
            done("Кадровый документ зарегистрирован", &id)
        }
        ["hr-documents", id, "sign-employee"] => {
            require(!u.via_legal_link, denied())?;
            let row = q("SELECT person, title FROM hr_document WHERE org=$1 AND id=$2 FOR UPDATE")
                .bind(org)
                .bind(id)
                .fetch_one(&mut *db)
                .await?;
            let person: Option<String> = row.get("person");
            let title: String = row.get("title");
            require(person.as_deref() == Some(u.person.as_str()), denied())?;
            q("UPDATE hr_document
                  SET employee_signed_at=now(),
                      status=CASE WHEN employer_signed_at IS NOT NULL THEN 'signed' ELSE 'employee_signed' END
                WHERE org=$1 AND id=$2")
            .bind(org)
            .bind(id)
            .execute(&mut *db)
            .await?;
            emit_notice(
                db,
                org,
                None,
                Some("hr"),
                "Документ подписан сотрудником",
                &title,
                "hr_document",
                Some("hrdocs"),
                Some(id),
            )
            .await?;
            done("Документ подписан сотрудником", id)
        }
        ["hr-documents", id, "sign-employer"] => {
            u.allow(&["director", "hr"])?;
            let row = q("SELECT person, title FROM hr_document WHERE org=$1 AND id=$2 FOR UPDATE")
                .bind(org)
                .bind(id)
                .fetch_one(&mut *db)
                .await?;
            let person: Option<String> = row.get("person");
            let title: String = row.get("title");
            q("UPDATE hr_document
                  SET employer_signed_at=now(), employer_signer=$3,
                      status=CASE WHEN employee_signed_at IS NOT NULL THEN 'signed' ELSE 'employer_signed' END
                WHERE org=$1 AND id=$2")
            .bind(org)
            .bind(id)
            .bind(actor)
            .execute(&mut *db)
            .await?;
            if let Some(p) = person {
                emit_notice(
                    db,
                    org,
                    Some(&p),
                    None,
                    "Документ подписан работодателем",
                    &title,
                    "hr_document",
                    Some("hrdocs"),
                    Some(id),
                )
                .await?;
            }
            done("Документ подписан работодателем", id)
        }
        ["hr-documents", id, "verify"] => {
            u.allow(&["hr"])?;
            q("UPDATE hr_document
                  SET verified_by=$3, verified_at=now(), status='verified'
                WHERE org=$1 AND id=$2 RETURNING id")
            .bind(org)
            .bind(id)
            .bind(actor)
            .fetch_one(&mut *db)
            .await?;
            done("Документ сверен кадрами", id)
        }
        ["pd-changes"] => {
            require(!u.via_legal_link, denied())?;
            let field_name = field(v, "fieldName")?;
            let new_value = field(v, "newValue")?;
            let reason = field(v, "reason")?;
            let scan_ref = opt_field(v, "scanRef")?;
            let adv2_required = v["adv2Required"].as_bool().unwrap_or(false);
            let adv2_status = "none";
            let id: String = scalar(
                "INSERT INTO pd_change_request(org,person,field_name,new_value,reason,scan_ref,adv2_required,adv2_status)
                 VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
            )
            .bind(org)
            .bind(&u.person)
            .bind(field_name)
            .bind(new_value)
            .bind(reason)
            .bind(scan_ref)
            .bind(adv2_required)
            .bind(adv2_status)
            .fetch_one(&mut *db)
            .await?;
            let body = format!("{field_name}: {reason}");
            emit_notice(
                db,
                org,
                None,
                Some("hr"),
                "Запрос на изменение ПДн",
                &body,
                "pd_change",
                Some("hrdocs"),
                Some(&id),
            )
            .await?;
            done("Запрос на изменение ПДн направлен в кадры", &id)
        }
        ["pd-changes", id, "review"] => {
            u.allow(&["hr"])?;
            let action = field(v, "action")?;
            require(
                matches!(action, "clarify" | "approve" | "reject"),
                invalid(),
            )?;
            let comment = opt_field(v, "comment")?;
            let adv2_status = opt_field(v, "adv2Status")?;
            if let Some(st) = adv2_status {
                require(matches!(st, "none" | "submitted" | "done"), invalid())?;
            }
            let adv2_note = opt_field(v, "adv2Note")?;
            let adv2_req = v.get("adv2Required").and_then(V::as_bool);
            let row = q(
                "SELECT person, field_name, new_value, reason FROM pd_change_request
                  WHERE org=$1 AND id=$2 FOR UPDATE",
            )
            .bind(org)
            .bind(id)
            .fetch_one(&mut *db)
            .await?;
            let person: String = row.get("person");
            let field_name: String = row.get("field_name");
            let new_value: String = row.get("new_value");
            let next_status = match action {
                "clarify" => "clarify",
                "approve" => "approved",
                _ => "rejected",
            };
            if action == "approve"
                && matches!(field_name.to_lowercase().as_str(), "name" | "фио" | "fio")
            {
                // Only 'name' may be automatically updated; SNILS number is NEVER altered.
                q("UPDATE employee SET name=$3, version=version+1 WHERE org=$1 AND id=$2")
                    .bind(org)
                    .bind(&person)
                    .bind(&new_value)
                    .execute(&mut *db)
                    .await?;
            }
            q("UPDATE pd_change_request
                  SET status=$3,
                      hr_comment=coalesce($4, hr_comment),
                      adv2_required=coalesce($5, adv2_required),
                      adv2_status=coalesce($6, adv2_status),
                      adv2_note=coalesce($7, adv2_note),
                      reviewed_by=$8,
                      reviewed_at=now()
                WHERE org=$1 AND id=$2")
            .bind(org)
            .bind(id)
            .bind(next_status)
            .bind(comment)
            .bind(adv2_req)
            .bind(adv2_status)
            .bind(adv2_note)
            .bind(actor)
            .execute(&mut *db)
            .await?;
            let title = match action {
                "approve" => "Изменение ПДн одобрено",
                "clarify" => "Кадры запросили уточнение по ПДн",
                _ => "Изменение ПДн отклонено",
            };
            let body = comment.or(adv2_note).unwrap_or(&field_name).to_string();
            emit_notice(
                db,
                org,
                Some(&person),
                None,
                title,
                &body,
                "pd_change",
                Some("hrdocs"),
                Some(id),
            )
            .await?;
            done(title, id)
        }
        ["authority-catalog"] => {
            u.allow(&["legal"])?;
            let title = field(v, "title")?;
            let scope = field(v, "scope")?;
            let allowed_actions = opt_field(v, "allowedActions")?;
            let doc_categories = opt_field(v, "docCategories")?;
            let exclusions = opt_field(v, "exclusions")?;
            let basis = opt_field(v, "basis")?;
            let id: String = scalar(
                "INSERT INTO authority_catalog(org,title,scope,allowed_actions,doc_categories,exclusions,basis,status,proposed_by)
                 VALUES($1,$2,$3,$4,$5,$6,$7,'pending_director',$8) RETURNING id",
            )
            .bind(org)
            .bind(title)
            .bind(scope)
            .bind(allowed_actions)
            .bind(doc_categories)
            .bind(exclusions)
            .bind(basis)
            .bind(actor)
            .fetch_one(&mut *db)
            .await?;
            emit_notice(
                db,
                org,
                None,
                Some("director"),
                "Новое полномочие на утверждение",
                title,
                "authority",
                Some("catalog"),
                Some(&id),
            )
            .await?;
            done("Полномочие направлено директору на утверждение", &id)
        }
        ["authority-catalog", id, "review"] => {
            u.allow(&["director"])?;
            let approve = v["approve"].as_bool().ok_or_else(invalid)?;
            let row = q("SELECT title FROM authority_catalog WHERE org=$1 AND id=$2 AND status='pending_director' FOR UPDATE")
                .bind(org)
                .bind(id)
                .fetch_optional(&mut *db)
                .await?
                .ok_or(Error(409, "Позиция реестра уже рассмотрена"))?;
            let title: String = row.get("title");
            let next = if approve { "active" } else { "rejected" };
            q("UPDATE authority_catalog SET status=$3, approved_by=$4, approved_at=now() WHERE org=$1 AND id=$2")
                .bind(org)
                .bind(id)
                .bind(next)
                .bind(actor)
                .execute(&mut *db)
                .await?;
            let notice_title = if approve {
                "Полномочие утверждено директором"
            } else {
                "Полномочие отклонено директором"
            };
            emit_notice(
                db,
                org,
                None,
                Some("legal"),
                notice_title,
                &title,
                "authority",
                Some("catalog"),
                Some(id),
            )
            .await?;
            done(notice_title, id)
        }
        _ => Err(missing()),
    }
}
