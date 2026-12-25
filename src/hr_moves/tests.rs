use super::moves::{
    build_move_summary, check_no_self_action, compute_route_code, initial_submit_routing,
};
use super::personal_cards::{normalize_blocks, parse_scans_payload, verify_block_scans};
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
