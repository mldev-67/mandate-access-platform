-- Rich synthetic demo dataset for interactive testing on Meridian («Завод Полярис» + «Завод Вектор»).
-- Idempotent: safe to run multiple times (uses deterministic demo-* IDs + ON CONFLICT DO NOTHING).
-- Contains ONLY fictional placeholder data (no real PII, no fake real INN/SNILS).

BEGIN;

DO $$
DECLARE
    v_pl text := '20000000-0000-4000-8000-000000000007'; -- ООО «Завод Полярис»
    v_vk text := '20000000-0000-4000-8000-000000000008'; -- ООО «Завод Вектор»
    v_yr text := '20000000-0000-4000-8000-000000000010'; -- ООО «Меридиан Право»
BEGIN
    -- 1. Active, expiring (<=7d, <=30d), draft (ready to sign by director!), and revoked MЧД powers.
    INSERT INTO power(id, org, person, scope, until_date, status, xml, signature, receipt, issued_by, version, created)
    VALUES
        (
            'demo-pwr-pl-01', v_pl, 'ПЛ-0954',
            'Подписание актов сдачи-приёмки услуг площадки СФО по договорам до 500 000 руб.',
            current_date + 5, 'active',
            '<Доверенность><ВерсияФормата>003</ВерсияФормата><Доверитель>ООО «Завод Полярис»</Доверитель><Представитель>Мельникова Валерия Алексеевна</Представитель><Полномочие>Подписание актов сдачи-приёмки услуг площадки СФО</Полномочие><Исключения>Без изменения цены, приёма оплаты и передоверия</Исключения></Доверенность>',
            'УКЭП-ДЕМО-ПЛ-0001-2026', 'ФНС-ДЕМО-ПЛ-1041', 'pl_volkova', 1, now() - interval '25 days'
        ),
        (
            'demo-pwr-pl-02', v_pl, 'ПЛ-0003',
            'Представление кадровых справок и выписок по запросам контрагентов в ЭДО',
            current_date + 22, 'active',
            '<Доверенность><ВерсияФормата>003</ВерсияФормата><Доверитель>ООО «Завод Полярис»</Доверитель><Представитель>Смирнова Юлия Вадимовна</Представитель><Полномочие>Представление кадровых справок в ЭДО</Полномочие><Исключения>Без права заключения договоров и передоверия</Исключения></Доверенность>',
            'УКЭП-ДЕМО-ПЛ-0001-2026', 'ФНС-ДЕМО-ПЛ-1042', 'pl_volkova', 1, now() - interval '40 days'
        ),
        (
            'demo-pwr-pl-03', v_pl, 'ПЛ-0004',
            'Получение материальных ценностей по накладным и подписание УПД на складе УФО',
            current_date + 150, 'active',
            '<Доверенность><ВерсияФормата>003</ВерсияФормата><Доверитель>ООО «Завод Полярис»</Доверитель><Представитель>Соловьёв Дмитрий Евгеньевич</Представитель><Полномочие>Получение ТМЦ и подписание УПД</Полномочие><Исключения>Без передоверия</Исключения></Доверенность>',
            'УКЭП-ДЕМО-ПЛ-0001-2026', 'ФНС-ДЕМО-ПЛ-1043', 'pl_volkova', 1, now() - interval '12 days'
        ),
        (
            'demo-pwr-pl-04', v_pl, 'ПЛ-0956',
            'Подписать в ЭДО спецификацию № 12 к договору поставки ПЛ-17 без изменения цены',
            current_date + 60, 'draft',
            '<Доверенность><ВерсияФормата>003</ВерсияФормата><Доверитель>ООО «Завод Полярис»</Доверитель><Представитель>Ветров Павел Евгеньевич</Представитель><Полномочие>Подписать в ЭДО спецификацию № 12 к договору поставки ПЛ-17 без изменения цены</Полномочие><Исключения>Без изменения цены, приёма оплаты и передоверия</Исключения></Доверенность>',
            NULL, NULL, NULL, 1, now() - interval '2 hours'
        ),
        (
            'demo-pwr-pl-05', v_pl, 'ПЛ-0005',
            'Подписание актов сверки расчётов за III квартал 2026 года',
            current_date + 90, 'revoked',
            '<Доверенность><ВерсияФормата>003</ВерсияФормата><Доверитель>ООО «Завод Полярис»</Доверитель><Представитель>Новиков Сергей Леонидович</Представитель><Полномочие>Подписание актов сверки за III квартал 2026</Полномочие></Доверенность>',
            'УКЭП-ДЕМО-ПЛ-0001-2026', 'ФНС-ДЕМО-ОТЗЫВ-1019', 'pl_volkova', 2, now() - interval '60 days'
        ),
        (
            'demo-pwr-vk-01', v_vk, 'ВК-0050',
            'Получение комплектующих на площадке ЦФО по договору ВК-09',
            current_date + 45, 'active',
            '<Доверенность><ВерсияФормата>003</ВерсияФормата><Доверитель>ООО «Завод Вектор»</Доверитель><Представитель>Никитина Полина Андреевна</Представитель><Полномочие>Получение комплектующих на площадке ЦФО</Полномочие></Доверенность>',
            'УКЭП-ДЕМО-ВК-0001-2026', 'ФНС-ДЕМО-ВК-2001', 'vk_dir', 1, now() - interval '15 days'
        )
    ON CONFLICT (id) DO NOTHING;

    -- 2. Mandate requests across ALL stages so every role (employee, lawyer, director) can click through.
    INSERT INTO mandate_request(id, org, person, scope, reason, until_date, stage, operator, counsel, counsel_org, counsel_dept, comment, revision, power, exclusions, created)
    VALUES
        (
            'demo-mr-pl-legal', v_pl, 'ПЛ-0956',
            'Получение оборудования на складе Новосибирска по товарной накладной № ПЛ-884',
            'Разовый выезд сервисной бригады площадки СФО на склад поставщика.',
            current_date + 35, 'legal', NULL, NULL, NULL, NULL, NULL, 1, NULL,
            'Без права изменения условий договора, приёма оплаты и передоверия',
            now() - interval '3 hours'
        ),
        (
            'demo-mr-pl-returned', v_pl, 'ПЛ-0955',
            'Подписание транспортных накладных по поставкам площадки СФО',
            'Нужно для оперативной приёмки материалов в Новосибирске.',
            current_date + 40, 'returned', NULL, 'yr_kovalev', v_yr, 'Правовой отдел ПЛ',
            'Уточните номер договора поставки и добавьте исключение о запрете передоверия.',
            2, NULL,
            'Без изменения цены',
            now() - interval '1 day'
        ),
        (
            'demo-mr-pl-xml', v_pl, 'ПЛ-0956',
            'Подписать в ЭДО спецификацию № 12 к договору поставки ПЛ-17 без изменения цены',
            'Одобрено юристом правового отдела ПЛ, готово к подписанию директором ООО «Завод Полярис».',
            current_date + 60, 'xml', NULL, 'yr_kovalev', v_yr, 'Правовой отдел ПЛ',
            'Формулировка проверена, ограничение по цене и передоверию включено.',
            2, 'demo-pwr-pl-04',
            'Без изменения цены, приёма оплаты и передоверия',
            now() - interval '2 hours'
        ),
        (
            'demo-mr-pl-issued', v_pl, 'ПЛ-0954',
            'Подписание актов сдачи-приёмки услуг площадки СФО по договорам до 500 000 руб.',
            'Регулярное закрытие актов на площадке СФО.',
            current_date + 5, 'xml', NULL, 'yr_kovalev', v_yr, 'Правовой отдел ПЛ',
            'Проверено, действующая МЧД истекает менее чем через 7 дней.',
            2, 'demo-pwr-pl-01',
            'Без изменения цены, приёма оплаты и передоверия',
            now() - interval '25 days'
        ),
        (
            'demo-mr-vk-legal', v_vk, 'ВК-0050',
            'Подписание акта входного контроля партии комплектующих ВК-402',
            'Проверка изоляции: видна только юристу Правового отдела ВК (yr_vk_lawyer).',
            current_date + 28, 'legal', NULL, NULL, NULL, NULL, NULL, 1, NULL,
            'Без изменения цены и передоверия',
            now() - interval '4 hours'
        )
    ON CONFLICT (id) DO NOTHING;

    -- 3. ELMA contract document for testing contract workflow / permissions.
    INSERT INTO elma_document(org, kind, title, body, author, reviewer)
    VALUES
        (
            v_pl, 'contract',
            'Договор поставки ПЛ-17 (учебный)',
            'Учебный проект договора поставки оборудования на площадку СФО (Новосибирск). Без реальных реквизитов и сумм.',
            'ПЛ-0955', 'ПЛ-0954'
        )
    ON CONFLICT (org, kind) DO NOTHING;

    -- 4. Internal access requests across manager / director / security / granted.
    INSERT INTO request(id, org, person, resource, reason, until_date, status, manager, director, security, comment, created)
    VALUES
        (
            'demo-req-pl-mgr', v_pl, 'ПЛ-0955',
            'Доступ к реестру закупок ПЛ (чтение)',
            'Сверка графика поставок для монтажа по заказу ПЛ-24.',
            current_date + 90, 'manager', NULL, NULL, NULL, NULL, now() - interval '5 hours'
        ),
        (
            'demo-req-pl-dir', v_pl, 'ПЛ-0956',
            'Выгрузка актов сверки в ЭДО',
            'Закрытие квартальных актов площадки СФО.',
            current_date + 60, 'security', 'pl_melnikova', NULL, NULL, 'Согласовано руководителем', now() - interval '1 day'
        ),
        (
            'demo-req-pl-sec', v_pl, 'ПЛ-0006',
            'Доступ к архиву конструкторской документации',
            'Подготовка сводного отчёта по обучению.',
            current_date + 30, 'security', 'pl_melnikova', 'pl_volkova', NULL, 'Согласовано директором', now() - interval '6 hours'
        ),
        (
            'demo-req-pl-ok', v_pl, 'ПЛ-0954',
            'Кабинет руководителя площадки СФО',
            'Плановое назначение.',
            current_date + 180, 'granted', 'pl_melnikova', 'pl_volkova', 'pl_security', 'Доступ выдан', now() - interval '14 days'
        )
    ON CONFLICT (id) DO NOTHING;

    -- 5. Seals in Polaris: 3 seal types x 3 serial copies = 9 seals (preserving existing person assignments).
    INSERT INTO seal(id, org, seal_type, serial_no, label, person, lost)
    VALUES
        ('ПЧ-ПЛ-01', v_pl, 'Основная гербовая печать', '№ 01', 'Основная гербовая печать · № 01', NULL, false),
        ('ПЧ-ПЛ-04', v_pl, 'Основная гербовая печать', '№ 02', 'Основная гербовая печать · № 02', 'ПЛ-0001', false),
        ('ПЧ-ПЛ-05', v_pl, 'Основная гербовая печать', '№ 03', 'Основная гербовая печать · № 03', NULL, false),
        ('ПЧ-ПЛ-02', v_pl, 'Печать для актов · Площадка СФО', '№ 01', 'Печать для актов · Площадка СФО · № 01', 'ПЛ-0954', false),
        ('ПЧ-ПЛ-06', v_pl, 'Печать для актов · Площадка СФО', '№ 02', 'Печать для актов · Площадка СФО · № 02', 'ПЛ-0955', false),
        ('ПЧ-ПЛ-07', v_pl, 'Печать для актов · Площадка СФО', '№ 03', 'Печать для актов · Площадка СФО · № 03', NULL, false),
        ('ПЧ-ПЛ-03', v_pl, 'Печать отдела закупок', '№ 01', 'Печать отдела закупок · № 01', NULL, false),
        ('ПЧ-ПЛ-08', v_pl, 'Печать отдела закупок', '№ 02', 'Печать отдела закупок · № 02', 'ПЛ-0956', false),
        ('ПЧ-ПЛ-09', v_pl, 'Печать отдела закупок', '№ 03', 'Печать отдела закупок · № 03', NULL, false)
    ON CONFLICT (id) DO UPDATE SET
        seal_type = EXCLUDED.seal_type,
        serial_no = EXCLUDED.serial_no,
        label = EXCLUDED.label;

    -- Sample seal handover/return acts so clicking a seal immediately shows history.
    INSERT INTO act(id, org, seal, person, kind, actor, created)
    VALUES
        ('demo-act-pl-01', v_pl, 'ПЧ-ПЛ-01', 'ПЛ-0001', 'Выдача', 'pl_hr', now() - interval '60 days'),
        ('demo-act-pl-02', v_pl, 'ПЧ-ПЛ-01', 'ПЛ-0001', 'Возврат', 'pl_hr', now() - interval '15 days'),
        ('demo-act-pl-03', v_pl, 'ПЧ-ПЛ-04', 'ПЛ-0001', 'Выдача', 'pl_hr', now() - interval '15 days'),
        ('demo-act-pl-04', v_pl, 'ПЧ-ПЛ-02', 'ПЛ-0954', 'Выдача', 'pl_hr', now() - interval '30 days'),
        ('demo-act-pl-05', v_pl, 'ПЧ-ПЛ-06', 'ПЛ-0955', 'Выдача', 'pl_hr', now() - interval '10 days'),
        ('demo-act-pl-06', v_pl, 'ПЧ-ПЛ-03', 'ПЛ-0956', 'Выдача', 'pl_hr', now() - interval '20 days'),
        ('demo-act-pl-07', v_pl, 'ПЧ-ПЛ-03', 'ПЛ-0956', 'Возврат', 'pl_hr', now() - interval '5 days'),
        ('demo-act-pl-08', v_pl, 'ПЧ-ПЛ-08', 'ПЛ-0956', 'Выдача', 'pl_hr', now() - interval '5 days')
    ON CONFLICT (id) DO NOTHING;

    -- 6. One suspended employee (maternity/leave) to demonstrate filter + badge + card.
    UPDATE employee
    SET status = 'suspended',
        leave_reason = 'Отпуск по уходу за ребёнком (демо)',
        leave_until = current_date + 180
    WHERE id = 'ПЛ-0007' AND org = v_pl AND login IS NULL AND status = 'active';

    -- 7. IT tickets & equipment.
    INSERT INTO ticket(id, org, person, subject, kind, result, created)
    VALUES
        ('demo-tkt-01', v_pl, 'ПЛ-0955', 'Выдача токена для личной ЭП (учебная заявка)', 'access', NULL, now() - interval '2 hours'),
        ('demo-tkt-02', v_pl, 'ПЛ-0954', 'Настройка корпоративного VPN на новом ноутбуке', 'vpn', NULL, now() - interval '1 day'),
        ('demo-tkt-03', v_pl, 'ПЛ-0004', 'Замена картриджа в отделе кадров', 'hardware', 'Выполнено', now() - interval '3 days')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO equipment(id, org, person, label)
    VALUES
        ('НОУТ-ПЛ-0955', v_pl, 'ПЛ-0955', 'Ноутбук сервисного инженера (учебный)'),
        ('НОУТ-ПЛ-0954', v_pl, 'ПЛ-0954', 'Ноутбук руководителя СФО (учебный)'),
        ('ТОК-ПЛ-001',   v_pl, 'ПЛ-0955', 'Рутокен (демо-носитель ЭП)'),
        ('МОН-ПЛ-003',   v_pl, 'ПЛ-0003', 'Монитор 27" Отдел кадров')
    ON CONFLICT (id) DO NOTHING;

    -- 8. Workspace messages, posts, and meetings so Collaboration tabs feel alive.
    INSERT INTO work_mail(id, org, sender, recipient, subject, body, created)
    VALUES
        (
            'demo-mail-01', v_pl, 'ПЛ-0954', 'ПЛ-0955',
            'Проверка заявки на МЧД по заказу ПЛ-24',
            'Виктор, проверь срок действия в заявке ПЛ-0955 и приложи основание для юриста правового отдела ПЛ.',
            now() - interval '3 hours'
        ),
        (
            'demo-mail-02', v_pl, 'ПЛ-0003', 'ПЛ-0954',
            'Напоминание о сроке МЧД (≤ 7 дней)',
            'Валерия, ваша действующая доверенность demo-pwr-pl-01 истекает через 5 дней. При необходимости подайте новую заявку.',
            now() - interval '1 day'
        ),
        (
            'demo-mail-03', v_pl, 'ПЛ-0010', 'ПЛ-0001',
            'Сводка ИБ перед защитой',
            'Все 10 обществ изолированы по RLS, вход строго через WireGuard VPN, журнал безопасности копируется в архив.',
            now() - interval '4 hours'
        )
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO work_post(id, org, sender, dept, body, created)
    VALUES
        (
            'demo-post-01', v_pl, 'ПЛ-0001', NULL,
            'Коллеги, тестирование выдачи и отзыва МЧД проходит на учебном наборе ООО «Завод Полярис». Реальные данные не вносить.',
            now() - interval '6 hours'
        ),
        (
            'demo-post-02', v_pl, 'ПЛ-0010', NULL,
            'Напоминание: вход в портал «Север» закрыт снаружи и работает только через клиент Север VPN.',
            now() - interval '2 hours'
        ),
        (
            'demo-post-03', v_pl, 'ПЛ-0954', 'Площадка СФО',
            'Команда Новосибирска: заявки на МЧД по монтажным актам подавайте минимум за 3 рабочих дня.',
            now() - interval '1 day'
        )
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO work_meeting(id, org, host, guest, title, location, starts, ends, status)
    VALUES
        (
            'demo-mtg-01', v_pl, 'ПЛ-0001', 'ПЛ-0954',
            'Согласование пакета МЧД площадки СФО',
            'Переговорная СФО / видеосвязь',
            now() + interval '1 day', now() + interval '1 day 45 minutes', 'invited'
        ),
        (
            'demo-mtg-02', v_pl, 'ПЛ-0010', 'ПЛ-0003',
            'Сверка журнала ИБ и статусов сотрудников',
            'Кабинет службы ИБ',
            now() + interval '2 days', now() + interval '2 days 30 minutes', 'accepted'
        )
    ON CONFLICT (id) DO NOTHING;

    -- 9. Synthetic counterparties & links (Art. 189 Civil Code demo — fictional example.test contacts).
    INSERT INTO counterparty(id, org, name, inn_masked, contact_email, phone, criticality, contract_ref)
    VALUES
        ('demo-cp-pl-1', v_pl, 'ООО «СибТехКомплект»', '•••• 4812', 'legal.sibtech@example.test', '+79000001001', 'high', 'Договор ПЛ-17'),
        ('demo-cp-pl-2', v_pl, 'АО «УралСнаб»', '•••• 9034', 'edo.uralsnab@example.test', '+79000001002', 'high', 'Заказ ПЛ-24'),
        ('demo-cp-pl-3', v_pl, 'ООО «Логистика СФО»', '•••• 2219', 'docs.logsfo@example.test', '+79000001003', 'normal', 'Договор перевозки ПЛ-08'),
        ('demo-cp-vk-1', v_vk, 'ООО «КазаньПрибор»', '•••• 7741', 'legal.kazanpribor@example.test', '+79000002001', 'high', 'Договор ВК-09')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO employee_counterparty(org, person, counterparty_id, basis)
    VALUES
        (v_pl, 'ПЛ-0955', 'demo-cp-pl-1', 'Акт монтажа по заказу ПЛ-24 к договору ПЛ-17'),
        (v_pl, 'ПЛ-0955', 'demo-cp-pl-2', 'Сопровождение поставок СФО'),
        (v_pl, 'ПЛ-0954', 'demo-cp-pl-1', 'Контроль закрытия актов площадки СФО'),
        (v_pl, 'ПЛ-0954', 'demo-cp-pl-3', 'Транспортные накладные СФО'),
        (v_pl, 'ПЛ-0956', 'demo-cp-pl-2', 'Спецификация № 12 к договору ПЛ-17'),
        (v_vk, 'ВК-0050', 'demo-cp-vk-1', 'Входной контроль комплектующих ВК-402')
    ON CONFLICT (org, person, counterparty_id) DO NOTHING;
END $$;

COMMIT;
