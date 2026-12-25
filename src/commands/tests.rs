use super::*;
use crate::commands::validate::revision;
#[test]
fn denial_log_never_copies_user_input() {
    assert_eq!(
        command_name(&["powers", "private-id", "sign"]),
        "Подписание МЧД"
    );
    assert_eq!(
        command_name(&["shipment", "private-text"]),
        "Обработка поставки"
    );
    assert_eq!(
        command_name(&["mandates", "private-id", "withdraw"]),
        "Отзыв заявки на МЧД"
    );
    assert_eq!(
        command_name(&["mandates", "private-id", "reject"]),
        "Отказ в выдаче МЧД"
    );
    assert_eq!(
        command_name(&["mandates", "private-id", "manager-approve"]),
        "Согласование МЧД руководителем"
    );
    assert_eq!(
        command_name(&["accounts", "private-id", "reset-2fa"]),
        "Сброс второго фактора (2FA)"
    );
    assert_eq!(
        command_name(&["units", "private-id", "disband"]),
        "Расформирование подразделения"
    );
    assert_eq!(command_name(&["private-route"]), "Команда портала");
}
#[test]
fn until_rejects_out_of_range_years() {
    for bad in ["20260-01-01", "202600-01-01", "1999-12-31", "2101-01-01"] {
        assert!(
            matches!(until(&json!({"until": bad})), Err(Error(422, _))),
            "expected 422 for {bad}"
        );
    }
    let ok = (Utc::now().date_naive() + chrono::Duration::days(7))
        .format("%Y-%m-%d")
        .to_string();
    assert!(until(&json!({"until": ok})).is_ok());
}
#[test]
fn dismissal_requires_the_exact_employee_number() {
    let expected = "ДЕМО-0148";
    assert!(confirm_number(&json!({"confirmNumber":" ДЕМО-0148 "}), expected).is_ok());
    for v in [
        json!({}),
        json!({"confirmNumber":148}),
        json!({"confirmNumber":"ДЕМО-148"}),
        json!({"confirmNumber":"ДЕМО-0149"}),
        json!({"confirmNumber":"Анна Ветрова"}),
    ] {
        assert!(matches!(confirm_number(&v, expected), Err(Error(422, _))));
    }
}
#[test]
fn revision_is_positive_and_cannot_wrap_to_a_valid_value() {
    assert!(matches!(revision(&json!({"revision":1})), Ok(1)));
    for n in [0_i64, -1, 4_294_967_297] {
        assert!(revision(&json!({"revision":n})).is_err());
    }
}
#[test]
fn contact_validation_accepts_standard_email_and_optional_phone() {
    assert!(matches!(
        validate_email("  user.name+1@company.ru "),
        Ok(s) if s == "user.name+1@company.ru"
    ));
    for bad in [
        "",
        "a@b",
        "bad email@test.ru",
        "@test.ru",
        "user@.ru",
        "user@ru.",
        "a@b..c",
        "a@b@c.ru",
    ] {
        assert!(validate_email(bad).is_err(), "expected error for {bad}");
    }
    assert!(matches!(validate_phone(&json!({})), Ok(None)));
    assert!(matches!(validate_phone(&json!({"phone": "   "})), Ok(None)));
    assert!(matches!(
        validate_phone(&json!({"phone": "+7 (900) 123-45-67"})),
        Ok(Some(s)) if s == "+7 (900) 123-45-67"
    ));
    for bad in ["123", "+7abc1234567", "+123456789012345678901"] {
        assert!(
            validate_phone(&json!({"phone": bad})).is_err(),
            "expected error for {bad}"
        );
    }
}
