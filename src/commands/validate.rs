use super::*;

pub(crate) fn field<'a>(v: &'a V, k: &str) -> Result<&'a str> {
    v[k].as_str()
        .map(str::trim)
        .filter(|x| !x.is_empty() && x.len() <= 500 && !x.chars().any(char::is_control))
        .ok_or_else(invalid)
}
pub(crate) fn opt_field<'a>(v: &'a V, k: &str) -> Result<Option<&'a str>> {
    match v.get(k) {
        None | Some(V::Null) => Ok(None),
        Some(val) => {
            let s = val.as_str().ok_or_else(invalid)?.trim();
            if s.is_empty() {
                return Ok(None);
            }
            require(
                s.len() <= 500 && !s.chars().any(char::is_control),
                invalid(),
            )?;
            Ok(Some(s))
        }
    }
}
pub(super) fn confirm_number(v: &V, number: &str) -> Result<()> {
    require(
        v["confirmNumber"].as_str().map(str::trim) == Some(number),
        Error(
            422,
            "Табельный номер не совпадает. Сверьте компанию и карточку сотрудника.",
        ),
    )
}
pub(super) fn validate_email(raw: &str) -> Result<String> {
    let s = raw.trim();
    if !(5..=120).contains(&s.len()) || s.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(invalid());
    }
    let Some((local, domain)) = s.split_once('@') else {
        return Err(invalid());
    };
    if local.is_empty()
        || domain.is_empty()
        || domain.contains('@')
        || !domain.contains('.')
        || domain.starts_with('.')
        || domain.ends_with('.')
        || domain.contains("..")
    {
        return Err(invalid());
    }
    Ok(s.to_owned())
}

pub(super) fn validate_phone(v: &V) -> Result<Option<String>> {
    let Some(raw) = v["phone"].as_str() else {
        return Ok(None);
    };
    let s = raw.trim();
    if s.is_empty() {
        return Ok(None);
    }
    let tail = s.strip_prefix('+').unwrap_or(s);
    if !(7..=20).contains(&tail.len())
        || !tail
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b' ' | b'-' | b'(' | b')'))
    {
        return Err(invalid());
    }
    Ok(Some(s.to_owned()))
}

pub(super) fn revision(v: &V) -> Result<i32> {
    v["revision"]
        .as_i64()
        .and_then(|n| i32::try_from(n).ok())
        .filter(|n| *n > 0)
        .ok_or_else(invalid)
}
pub(crate) fn valid_year(year: i32) -> Result<()> {
    require(
        (2000..=2100).contains(&year),
        Error(422, "Укажите корректный год (4 цифры, 2000–2100)"),
    )
}
pub(super) fn until(v: &V) -> Result<NaiveDate> {
    let d = field(v, "until")?
        .parse::<NaiveDate>()
        .map_err(|_| invalid())?;
    valid_year(chrono::Datelike::year(&d))?;
    require(d >= Utc::now().date_naive(), invalid())?;
    Ok(d)
}

// Never include untrusted route segments or the submitted body in denial logs.
pub(super) fn command_name(parts: &[&str]) -> &'static str {
    match parts {
        ["alerts", "read"] => "Чтение уведомлений",
        ["workspace", ..] => "Общение и файлы",
        ["notifications", _, "handed"] => "Вручение уведомления",
        ["accounts", _, "logout"] => "Завершение сеансов",
        ["accounts", _, "reset-2fa"] => "Сброс второго фактора (2FA)",
        ["me", "contact"] => "Личные контакты",
        ["units", _, "disband"] => "Расформирование подразделения",
        ["units", _, "delete"] => "Удаление подразделения",
        ["units", ..] => "Управление отделами",
        ["employees", _, "transfer"] => "Перевод сотрудника",
        ["employees"] => "Приём сотрудника",
        ["employees", _, "certificate"] => "Учёт сертификата",
        ["cases", _, "correct"] => "Исправление увольнения",
        ["cases", _, "review"] => "Проверка исправления увольнения",
        ["cases", _, "director-approve"] => "Подтверждение увольнения директором",
        ["cases", _, "director-reject"] => "Отклонение увольнения директором",
        ["cases", _, "confirm-security"] => "Подтверждение задач ИБ",
        ["cases", _, "t8-meta"] => "Данные приказа Т-8",
        ["employees", _, "suspend"] => "Приостановка сотрудника",
        ["employees", _, "resume"] => "Возврат сотрудника в штат",
        ["employments", _, "cancel"] => "Отмена приказа",
        ["employments", _, "dismiss"] => "Увольнение сотрудника",
        ["fns"] => "Настройка имитатора ФНС",
        ["mandates"] => "Заявка на МЧД",
        ["mandates", _, "manager-approve"] => "Согласование МЧД руководителем",
        ["mandates", _, "manager-reject"] => "Отклонение МЧД руководителем",
        ["mandates", _, "resubmit"] => "Повторная подача заявки на МЧД",
        ["mandates", _, "withdraw"] => "Отзыв заявки на МЧД",
        ["mandates", _, "return"] => "Возврат заявки на МЧД",
        ["mandates", _, "reject"] => "Отказ в выдаче МЧД",
        ["mandates", _, _] => "Проверка заявки на МЧД",
        ["powers", _, "sign"] => "Подписание МЧД",
        ["powers", _, "reject"] => "Возврат МЧД",
        ["powers", _, "revoke"] => "Отзыв МЧД",
        ["powers", _, "request-revoke"] => "Запрос на отзыв полномочий",
        ["powers", _, "revoke-reject"] => "Отклонение отзыва полномочий",
        ["powers", _, "confirm-renewal"] => "Подтверждение продления МЧД",
        ["hr-documents"] | ["hr-documents", _, _] => "Кадровые документы",
        ["pd-changes"] | ["pd-changes", _, "review"] => "Изменение персональных данных",
        ["authority-catalog"] | ["authority-catalog", _, "review"] => "Реестр полномочий",
        ["requests"] => "Заявка на доступ",
        ["requests", _, "decisions"] => "Согласование доступа",
        ["grants", _, "close"] => "Закрытие доступа",
        ["devices", _, "revoke"] => "Отзыв профиля VPN",
        ["seals", _, _] => "Учёт печати",
        ["resources", "approval", "approve"] => "Согласование закупки",
        ["resources", "contract", "sign"] => "Подписание договора",
        ["shipment", _] => "Обработка поставки",
        ["network", "toggle"] => "Управление офисной сетью",
        ["tickets", ..] => "Обращение в поддержку",
        ["equipment", ..] => "Учёт техники",
        _ => "Команда портала",
    }
}
