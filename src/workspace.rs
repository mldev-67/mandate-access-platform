use super::*;
use crate::commands::Outcome;
use base64::engine::general_purpose::STANDARD;

const FILE_LIMIT: usize = 512 * 1024;
const QUOTA: i64 = 8 * 1024 * 1024;

// This is polled alongside the dashboard. Never send message bodies or
// attachment bytes until the user actually opens the private object.
pub async fn view(db: &mut PgConnection, u: &User) -> Result<V> {
    if u.all_orgs || (u.security_holding && u.org != u.home_org) {
        return Ok(json!({
            "dept": "",
            "mail": [],
            "files": [],
            "used": 0,
            "meetings": [],
            "chat": []
        }));
    }
    let result=scalar::<_,V>(r#"
 WITH me AS (
   SELECT id,org,dept FROM employed WHERE org=$1 AND id=$2
 ), mail AS (
   (SELECT id,sender,recipient,created,opened,subject FROM work_mail
    WHERE org=$1 AND sender=$2 ORDER BY created DESC LIMIT 100)
   UNION ALL
   (SELECT id,sender,recipient,created,opened,subject FROM work_mail
    WHERE org=$1 AND recipient=$2 ORDER BY created DESC LIMIT 100)
 ), files AS (
   SELECT f.id,f.filename,f.created,f.owner,e.name owner_name,octet_length(f.content) bytes,
     CASE WHEN f.owner=$2 THEN ARRAY(
        SELECT r.reader FROM work_reader r WHERE r.org=f.org AND r.file_id=f.id ORDER BY r.created
     ) ELSE ARRAY[]::text[] END readers
   FROM work_file f JOIN employed e ON e.org=f.org AND e.id=f.owner
   WHERE f.org=$1 AND (f.owner=$2 OR EXISTS (
     SELECT FROM work_reader r WHERE r.org=f.org AND r.file_id=f.id AND r.reader=$2
   )) ORDER BY f.created DESC LIMIT 250
 ), meetings AS (
   SELECT m.id,m.title,m.location,m.host,m.guest,m.starts,m.ends,m.status,e.name colleague
   FROM work_meeting m JOIN employee e ON e.org=m.org AND e.id=CASE WHEN m.host=$2 THEN m.guest ELSE m.host END
   WHERE m.org=$1 AND (m.host=$2 OR m.guest=$2)
   ORDER BY (m.ends<now()), CASE WHEN m.ends>=now() THEN m.starts END ASC,m.starts DESC LIMIT 100
 ), posts AS (
   (SELECT p.id,p.body,p.created,p.sender,p.dept FROM work_post p JOIN me ON me.org=p.org AND me.dept=p.dept
    ORDER BY created DESC LIMIT 50)
   UNION ALL
   (SELECT id,body,created,sender,dept FROM work_post WHERE org=$1 AND dept IS NULL
    ORDER BY created DESC LIMIT 50)
 )
 SELECT jsonb_build_object(
   'dept',me.dept,
   'mail',coalesce((SELECT jsonb_agg(to_jsonb(m)||jsonb_build_object('colleague',e.name) ORDER BY m.created DESC)
      FROM mail m JOIN employee e ON e.org=$1 AND e.id=CASE WHEN m.sender=$2 THEN m.recipient ELSE m.sender END),'[]'),
   'files',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.created DESC) FROM files f),'[]'),
   'used',(SELECT coalesce(sum(octet_length(content)),0) FROM work_file WHERE org=$1 AND owner=$2),
   'meetings',coalesce((SELECT jsonb_agg(to_jsonb(m)) FROM meetings m),'[]'),
   'chat',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('name',e.name) ORDER BY p.created)
      FROM posts p JOIN employee e ON e.org=$1 AND e.id=p.sender),'[]')
 ) FROM me
 "#).bind(&u.org).bind(&u.person).fetch_one(db).await?;
    Ok(result)
}

fn field<'a>(v: &'a V, name: &str, limit: usize) -> Result<&'a str> {
    let s = v[name].as_str().ok_or_else(invalid)?.trim();
    let single_line = name != "body";
    require(
        !s.is_empty()
            && s.chars().count() <= limit
            && !s.chars().any(|c| {
                (c.is_control() && (single_line || !matches!(c, '\n' | '\r' | '\t')))
                    || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
            }),
        invalid(),
    )?;
    Ok(s)
}
async fn colleague<'a>(db: &mut PgConnection, u: &User, v: &'a V) -> Result<&'a str> {
    let person = field(v, "person", 64)?;
    require(
        person != u.person,
        Error(422, "Выберите другого сотрудника"),
    )?;
    require(
        scalar::<_, bool>("SELECT EXISTS(SELECT FROM employed WHERE org=$1 AND id=$2)")
            .bind(&u.org)
            .bind(person)
            .fetch_one(db)
            .await?,
        denied(),
    )?;
    Ok(person)
}
fn filename_valid(name: &str, contents: &[u8]) -> bool {
    if name.starts_with('.')
        || !name
            .chars()
            .all(|c| c.is_alphanumeric() || " ._()-№".contains(c))
    {
        return false;
    }
    match name
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("txt") => std::str::from_utf8(contents).is_ok_and(|s| {
            !s.chars()
                .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
        }),
        Some("pdf") => contents.starts_with(b"%PDF-"),
        Some("jpg" | "jpeg") => contents.starts_with(&[255, 216, 255]),
        Some("png") => contents.starts_with(b"\x89PNG\r\n\x1a\n"),
        _ => false,
    }
}
fn done(action: &'static str, object: impl Into<String>) -> Result<Outcome> {
    Ok((action, object.into(), json!({})))
}

pub async fn apply(db: &mut PgConnection, u: &User, path: &[&str], v: &V) -> Result<Outcome> {
    let org = &u.org;
    let me = &u.person;
    match path {
        ["mail"] => {
            let recipient = colleague(db, u, v).await?;
            let id:String=scalar("INSERT INTO work_mail(org,sender,recipient,subject,body) VALUES($1,$2,$3,$4,$5) RETURNING id")
 .bind(org).bind(me).bind(recipient).bind(field(v,"subject",120)?).bind(field(v,"body",5000)?).fetch_one(db).await?;
            done("Письмо отправлено", id)
        }
        ["mail", id, "read"] => {
            let stored:String=scalar("UPDATE work_mail SET opened=coalesce(opened,now()) WHERE org=$1 AND id=$2 AND recipient=$3 RETURNING id")
 .bind(org).bind(id).bind(me).fetch_optional(db).await?.ok_or_else(denied)?;
            done("Письмо прочитано", stored)
        }
        ["files"] => {
            let filename = field(v, "filename", 120)?;
            let encoded = v["content"].as_str().ok_or_else(invalid)?;
            let too_big = || Error(422, "Файл должен быть от 1 байта до 512 КБ");
            require(
                !encoded.is_empty() && encoded.len() <= FILE_LIMIT.div_ceil(3) * 4,
                too_big(),
            )?;
            let bytes = STANDARD.decode(encoded).map_err(|_| invalid())?;
            require(!bytes.is_empty() && bytes.len() <= FILE_LIMIT, too_big())?;
            require(
                filename_valid(filename, &bytes),
                Error(
                    422,
                    "Проверьте имя и содержимое файла. Поддерживаются TXT, PDF, JPEG и PNG",
                ),
            )?;
            // The command handler serializes modifications per organization before
            // reaching this check. Parallel uploads cannot both consume the last space.
            let (count,used)=sqlx::query_as::<_,(i64,i64)>("SELECT count(*),coalesce(sum(octet_length(content)),0) FROM work_file WHERE org=$1 AND owner=$2")
 .bind(org).bind(me).fetch_one(&mut *db).await?;
            require(
                count < 64 && used + bytes.len() as i64 <= QUOTA,
                Error(
                    409,
                    "Освободите место. Допускается до 64 файлов общим объёмом 8 МБ",
                ),
            )?;
            let id:String=scalar("INSERT INTO work_file(org,owner,filename,content) VALUES($1,$2,$3,$4) RETURNING id")
 .bind(org).bind(me).bind(filename).bind(bytes).fetch_one(db).await?;
            done("Файл загружен", id)
        }
        ["files", id, action @ ("share" | "unshare" | "remove")] => {
            let stored: String =
                scalar("SELECT id FROM work_file WHERE org=$1 AND owner=$2 AND id=$3 FOR UPDATE")
                    .bind(org)
                    .bind(me)
                    .bind(id)
                    .fetch_optional(&mut *db)
                    .await?
                    .ok_or_else(denied)?;
            if *action == "remove" {
                q("DELETE FROM work_file WHERE org=$1 AND id=$2 AND owner=$3")
                    .bind(org)
                    .bind(&stored)
                    .bind(me)
                    .execute(db)
                    .await?;
                return done("Файл удалён", stored);
            }
            let grant = *action == "share";
            let reader = if grant {
                colleague(db, u, v).await?
            } else {
                field(v, "person", 64)?
            };
            let sql = if grant {
                "INSERT INTO work_reader(org,file_id,reader) VALUES($1,$2,$3) ON CONFLICT DO NOTHING"
            } else {
                "DELETE FROM work_reader WHERE org=$1 AND file_id=$2 AND reader=$3"
            };
            let changed = q(sql)
                .bind(org)
                .bind(&stored)
                .bind(reader)
                .execute(db)
                .await?
                .rows_affected();
            require(changed == 1, Error(409, "Разрешение уже изменено"))?;
            done(
                if grant {
                    "Доступ к файлу открыт"
                } else {
                    "Доступ к файлу отозван"
                },
                format!("{stored} · {reader}"),
            )
        }
        ["meetings"] => {
            let guest = colleague(db, u, v).await?;
            let starts = field(v, "starts", 48)?
                .parse::<chrono::DateTime<Utc>>()
                .map_err(|_| invalid())?;
            crate::commands::valid_year(chrono::Datelike::year(&starts))?;
            let minutes = v["minutes"].as_i64().ok_or_else(invalid)?;
            require(
                starts > Utc::now()
                    && starts < Utc::now() + chrono::Duration::days(366)
                    && (5..=720).contains(&minutes),
                Error(
                    422,
                    "Выберите время в течение ближайшего года и длительность от 5 до 720 минут",
                ),
            )?;
            let id:String=scalar("INSERT INTO work_meeting(org,host,guest,title,location,starts,ends) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id")
 .bind(org).bind(me).bind(guest).bind(field(v,"title",120)?).bind(field(v,"location",120)?).bind(starts).bind(starts+chrono::Duration::minutes(minutes)).fetch_one(db).await?;
            done("Приглашение на встречу отправлено", id)
        }
        ["meetings", id, "reply"] => {
            let yes = v["accept"].as_bool().ok_or_else(invalid)?;
            let updated:String=scalar("UPDATE work_meeting SET status=$4 WHERE org=$1 AND guest=$2 AND id=$3 AND status<>'cancelled' AND ends>now() RETURNING id")
 .bind(org).bind(me).bind(id).bind(if yes{"accepted"}else{"declined"}).fetch_optional(db).await?.ok_or_else(denied)?;
            done(
                if yes {
                    "Участие подтверждено"
                } else {
                    "Приглашение отклонено"
                },
                updated,
            )
        }
        ["meetings", id, "cancel"] => {
            let updated:String=scalar("UPDATE work_meeting SET status='cancelled' WHERE org=$1 AND host=$2 AND id=$3 AND status<>'cancelled' AND ends>now() RETURNING id")
 .bind(org).bind(me).bind(id).fetch_optional(db).await?.ok_or_else(denied)?;
            done("Встреча отменена", updated)
        }
        ["chat"] => {
            let department = match field(v, "channel", 16)? {
                "company" => false,
                "department" => true,
                _ => return Err(invalid()),
            };
            let id:String=scalar("INSERT INTO work_post(org,sender,dept,body) SELECT org,id,CASE WHEN $3 THEN dept END,$4 FROM employed WHERE org=$1 AND id=$2 RETURNING id")
 .bind(org).bind(me).bind(department).bind(field(v,"body",1000)?).fetch_one(db).await?;
            done("Сообщение отправлено", id)
        }
        _ => Err(missing()),
    }
}

pub async fn read(db: &mut PgConnection, u: &User, path: &[&str]) -> Result<Response> {
    let org = &u.org;
    let me = &u.person;
    match path {
        ["mail", id] => {
            let body:Option<String>=scalar("SELECT body FROM work_mail WHERE org=$1 AND id=$2 AND (sender=$3 OR recipient=$3) AND EXISTS(SELECT FROM employed WHERE org=$1 AND id=$3)")
 .bind(org).bind(id).bind(me).fetch_optional(&mut *db).await?;
            let Some(body) = body else {
                audit(db, org, &u.login, "Отказ в доступе", "Внутренняя почта").await?;
                return Err(missing());
            };
            audit(db, org, &u.login, "Просмотр письма", id).await?;
            Ok((
                [("cache-control", "private, no-store")],
                Json(json!({"body":body})),
            )
                .into_response())
        }
        ["files", id] => {
            let file=sqlx::query_as::<_,(String,Vec<u8>)>(
 "SELECT f.filename,f.content FROM work_file f JOIN employed e ON e.id=f.owner AND e.org=f.org
 WHERE f.org=$1 AND f.id=$2 AND EXISTS(SELECT FROM employed WHERE org=$1 AND id=$3)
 AND (f.owner=$3 OR EXISTS(SELECT FROM work_reader r WHERE r.org=f.org AND r.file_id=f.id AND r.reader=$3))")
 .bind(org).bind(id).bind(me).fetch_optional(&mut *db).await?;
            let Some((name, bytes)) = file else {
                audit(db, org, &u.login, "Отказ в доступе", "Файлы").await?;
                return Err(missing());
            };
            audit(db, org, &u.login, "Скачивание файла", id).await?;
            let encoded = name
                .as_bytes()
                .iter()
                .map(|b| format!("%{b:02X}"))
                .collect::<String>();
            let attachment = format!("attachment; filename*=UTF-8''{encoded}");
            Ok((
                [
                    ("content-type", "application/octet-stream"),
                    ("content-disposition", attachment.as_str()),
                    ("cache-control", "private, no-store"),
                    ("content-security-policy", "sandbox; default-src 'none'"),
                    ("x-content-type-options", "nosniff"),
                ],
                bytes,
            )
                .into_response())
        }
        _ => Err(missing()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn files_are_download_only_with_limited_types() {
        assert!(filename_valid("Накладная №1.txt", "Договор".as_bytes()));
        for name in [
            "../secret.txt",
            "bad.html",
            "note.txt\r\n",
            "doc.pdf",
            "malicious.svg",
        ] {
            assert!(!filename_valid(name, b"example"));
        }
        assert!(!filename_valid("image.jpg", b"not an image"));
    }
}
