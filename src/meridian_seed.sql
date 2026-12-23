-- Meridian holding dataset loader.
-- Requires schema meridian_source populated by output/meridian/import.sql.
-- Safe and idempotent: guarded by seed version 100.
-- Never creates 25,000 logins/VPN profiles, never invents INN/SNILS,
-- never grants elevated roles by job title or name matching.
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM seed WHERE version = 100) THEN
        IF to_regclass('meridian_source.companies') IS NULL
           OR to_regclass('meridian_source.employees') IS NULL
           OR to_regclass('meridian_source.owners') IS NULL
           OR to_regclass('meridian_source.routes') IS NULL THEN
            RAISE EXCEPTION 'meridian_source schema is missing; run output/meridian/import.sql first';
        END IF;

        -- Opaque deterministic org IDs (code column is the business key; code never checks UUID digits).
        INSERT INTO org(id, code, title, city, hq, activity, online, fns_mode, has_warehouse, can_finish_shipment, dataset)
        SELECT
            CASE c.code
                WHEN 'АО' THEN '20000000-0000-4000-8000-000000000001'
                WHEN 'УП' THEN '20000000-0000-4000-8000-000000000002'
                WHEN 'СВ' THEN '20000000-0000-4000-8000-000000000003'
                WHEN 'ЦФ' THEN '20000000-0000-4000-8000-000000000004'
                WHEN 'ФН' THEN '20000000-0000-4000-8000-000000000005'
                WHEN 'ПР' THEN '20000000-0000-4000-8000-000000000006'
                WHEN 'ПЛ' THEN '20000000-0000-4000-8000-000000000007'
                WHEN 'ВК' THEN '20000000-0000-4000-8000-000000000008'
                WHEN 'ЛГ' THEN '20000000-0000-4000-8000-000000000009'
                WHEN 'ЮР' THEN '20000000-0000-4000-8000-000000000010'
            END,
            c.code, c.title, c.hq, c.hq, c.activity, true, 'online', false, false, 'meridian'
        FROM meridian_source.companies c
        ORDER BY c.page;

        -- Corporate ownership graph (does NOT grant access or signing rights).
        INSERT INTO org_owner(company, owner, external_owner, percent)
        SELECT co.id, ow.id, o.external_owner, o.percent
        FROM meridian_source.owners o
        JOIN org co ON co.code = o.company
        LEFT JOIN org ow ON ow.code = o.owner;

        -- 182 (company, department) units; root is 'Руководство' per legal entity.
        INSERT INTO department(org, name)
        SELECT DISTINCT o.id, m.department
        FROM meridian_source.employees m
        JOIN org o ON o.code = m.company
        ON CONFLICT (org, name) DO NOTHING;

        UPDATE department d SET parent = r.id
        FROM department r
        WHERE r.org = d.org AND r.name = 'Руководство' AND d.id <> r.id;

        -- All 25,000 employees with NULL login and explicit missing_source requisites.
        -- Role defaults strictly to 'employee' (including all 39 'Администратор сайта').
        INSERT INTO employee(
            id, org, login, name, number, job, dept, city, role,
            inn, snils, requisites_status, source_page, active
        )
        SELECT
            m.number, o.id, NULL, m.full_name, m.number, m.job, m.department, m.city, 'employee',
            NULL, NULL, 'missing_source', m.page, true
        FROM meridian_source.employees m
        JOIN org o ON o.code = m.company;

        -- Direct manager chain (24,990 rows; 10 root general directors remain NULL).
        UPDATE employee e
        SET manager_id = m.manager
        FROM meridian_source.employees m
        WHERE e.number = m.number AND m.manager IS NOT NULL;

        -- Ensure FK (org, dept) -> department(org, name) exists in Meridian too.
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employee_department') THEN
            ALTER TABLE employee ADD CONSTRAINT employee_department
                FOREIGN KEY (org, dept) REFERENCES department(org, name) ON UPDATE CASCADE;
        END IF;

        -- Explicit legal service links from each client company to its dedicated
        -- department inside ООО «Меридиан Право» (ЮР).
        INSERT INTO legal_client_link(org, legal_org, legal_department, enabled, basis, subject, exclusions)
        SELECT co.id, lo.id, r.department, true,
               'Договор правового сопровождения МЧД (учебный справочник, стр. ' || r.page || ')',
               r.subject, r.exclusions
        FROM meridian_source.routes r
        JOIN org co ON co.code = r.company
        JOIN org lo ON lo.code = 'ЮР';

        -- Named demo accounts only (linked explicitly by employee number, never by FIO or job title).
        UPDATE employee e
        SET login = m.login,
            role = m.role,
            cert = current_date + m.cert_days
        FROM (VALUES
            ('ПЛ-0955', 'pl_semenov',   'employee', 180),
            ('ПЛ-0954', 'pl_melnikova', 'manager',  180),
            ('ПЛ-0001', 'pl_volkova',   'director', 180),
            ('ПЛ-0003', 'pl_hr',        'hr',       180),
            ('ПЛ-0010', 'pl_security',  'security', 180),
            ('ЮР-0349', 'yr_kovalev',   'legal',    180),
            ('ЮР-0399', 'yr_vk_lawyer', 'legal',    180),
            ('ПР-0001', 'pr_polyakova', 'director', 180)
        ) AS m(number, login, role, cert_days)
        JOIN account a ON a.login = m.login
        WHERE e.number = m.number;

        -- Keep department.manager synced for ПЛ-0954 in 'Площадка СФО' for visibility.
        UPDATE department d
        SET manager = 'ПЛ-0954'
        FROM org o
        WHERE d.org = o.id AND o.code = 'ПЛ' AND d.name = 'Площадка СФО';

        -- Example mandate request from PDF page 9 (stays in 'legal' stage; NOT an active power!).
        -- Uses 2027-01-31 while current_date <= 2027-01-25, otherwise extends for future demo runs.
        INSERT INTO mandate_request(org, person, scope, reason, until_date, stage, revision, exclusions)
        SELECT o.id, 'ПЛ-0955',
               'Подписать в ЭДО один акт монтажа по заказу ПЛ-24 к договору ПЛ-17',
               'Сервисный инженер площадки СФО (Новосибирск): однократное подписание акта монтажа по заказу ПЛ-24 к договору ПЛ-17.',
               CASE WHEN current_date <= DATE '2027-01-25' THEN DATE '2027-01-31' ELSE current_date + 30 END,
               'legal', 1,
               'Без изменения цены, приёма оплаты и передоверия'
        FROM org o
        WHERE o.code = 'ПЛ';

        -- Keep a demo seal free in ПЛ for HR visibility, and a placeholder shipment row for dashboard compatibility.
        INSERT INTO seal(id, org, label)
        SELECT 'ПЧ-ПЛ-01', o.id, 'Канцелярия завода Полярис'
        FROM org o WHERE o.code = 'ПЛ'
        ON CONFLICT DO NOTHING;

        INSERT INTO shipment(id) VALUES ('ПОСТ-001') ON CONFLICT DO NOTHING;

        -- Demo personal contacts (synthetic example.test domain + mock SMS fallback number).
        INSERT INTO notice_contact(person, mailbox, phone, verified_at)
        VALUES ('ПЛ-0955', 'personal.pl_semenov@example.test', '+79000000955', now())
        ON CONFLICT DO NOTHING;

        INSERT INTO seed VALUES (100);
    END IF;
    -- Additive demo accounts for the remaining 7 Meridian companies (idempotent, version 101).
    IF NOT EXISTS (SELECT FROM seed WHERE version = 101) THEN
        UPDATE employee e
        SET login = m.login,
            role = m.role,
            cert = current_date + 180
        FROM (VALUES
            ('АО-0001', 'ao_dir', 'director'),
            ('УП-0001', 'up_dir', 'director'),
            ('СВ-0001', 'sv_dir', 'director'),
            ('ЦФ-0001', 'cf_dir', 'director'),
            ('ФН-0001', 'fn_dir', 'director'),
            ('ВК-0001', 'vk_dir', 'director'),
            ('ЛГ-0001', 'lg_dir', 'director')
        ) AS m(number, login, role)
        JOIN account a ON a.login = m.login
        WHERE e.number = m.number AND e.login IS NULL;
        INSERT INTO seed VALUES (101);
    END IF;
END $$;
