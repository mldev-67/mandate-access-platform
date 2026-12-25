-- Migrations run as portal. The serving process never receives this password.
-- Cross-company tasks use the minimum identity and scheduling data they need.
CREATE OR REPLACE VIEW assigned_login AS SELECT DISTINCT login FROM employee;
CREATE OR REPLACE VIEW due_dismissal AS
 SELECT id, org, login FROM employee WHERE fired<=now() AND active;
GRANT SELECT ON assigned_login, due_dismissal TO portal_web;
GRANT SELECT (id,org,login,name,number,role,dept,job,cert,fired,can_sign,city,manager_id,requisites_status,status,leave_reason,leave_until) ON employed TO portal_web;
GRANT SELECT ON authorized_device TO portal_web;
GRANT SELECT, UPDATE(login) ON account TO portal_web;
GRANT SELECT, UPDATE ON device, org, shipment TO portal_web;
GRANT SELECT ON org_owner, legal_client_link TO portal_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON session, challenge TO portal_web;
GRANT SELECT, INSERT ON commands TO portal_web;
GRANT SELECT ON employee_supervisor, elma_rights TO portal_web;
GRANT SELECT, INSERT, UPDATE ON public.notice_contact TO portal_web;
GRANT SELECT, INSERT, UPDATE ON task, operation, fns_incident TO portal_web;
ALTER VIEW elma_rights SET (security_invoker=true);
ALTER VIEW employee_supervisor SET (security_invoker=true);
DO $$
DECLARE
    tab text;
BEGIN
    FOREACH tab IN ARRAY ARRAY[
        'employee','employee_transfer','department','dismissal','correction',
        'power','mandate_request','mandate_return','fns_receipt','request','elma_document',
        'act','seal','ticket','equipment','work_file','work_reader','work_mail','work_post','work_meeting'
    ] LOOP
        EXECUTE format('GRANT SELECT,INSERT,UPDATE ON public.%I TO portal_web',tab);
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tab);
        EXECUTE format('DROP POLICY IF EXISTS tenant ON public.%I',tab);
        EXECUTE format('CREATE POLICY tenant ON public.%I TO portal_web
          USING (org=current_setting(''sever.org'',true) OR current_setting(''sever.scope'',true)=''all'')
          WITH CHECK (org=current_setting(''sever.org'',true))',tab);
    END LOOP;
END $$;

GRANT DELETE ON work_file, work_reader TO portal_web;
GRANT DELETE ON public.department TO portal_web;

-- One-time VPN invite table stays tenant-isolated under RLS.
GRANT SELECT, INSERT, UPDATE ON public.vpn_invite TO portal_web;
ALTER TABLE public.vpn_invite ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant ON public.vpn_invite;
CREATE POLICY tenant ON public.vpn_invite TO portal_web
  USING (org=current_setting('sever.org',true) OR current_setting('sever.scope',true)='all')
  WITH CHECK (org=current_setting('sever.org',true));

-- Narrow SECURITY DEFINER enrollment function: atomically consumes a single-use
-- invite code hash, checks active employment, allocates a free 10.77.0.x address,
-- registers ONLY the client-generated public key, and logs to security_log.audit.
CREATE OR REPLACE FUNCTION public.consume_vpn_invite(
    p_code_hash text,
    p_pub text,
    p_label text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_inv vpn_invite%ROWTYPE;
    v_ip text;
    v_profile text;
    v_label text;
BEGIN
    PERFORM pg_advisory_xact_lock(7751828);

    SELECT * INTO v_inv
    FROM vpn_invite
    WHERE code_hash = p_code_hash
      AND used_at IS NULL
      AND revoked_at IS NULL
      AND expires_at > now()
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM employed WHERE org = v_inv.org AND login = v_inv.login
    ) THEN
        RAISE EXCEPTION 'EMPLOYER_INACTIVE' USING ERRCODE = 'P0002';
    END IF;

    IF EXISTS (SELECT 1 FROM device WHERE pub = p_pub) THEN
        RAISE EXCEPTION 'PUBKEY_EXISTS' USING ERRCODE = '23505';
    END IF;

    SELECT '10.77.0.' || n::text INTO v_ip
    FROM generate_series(2, 254) AS n
    WHERE NOT EXISTS (SELECT 1 FROM device WHERE ip = '10.77.0.' || n::text)
    ORDER BY n
    LIMIT 1;

    IF v_ip IS NULL THEN
        RAISE EXCEPTION 'POOL_EXHAUSTED' USING ERRCODE = '53200';
    END IF;

    v_profile := 'dev-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
    v_label := coalesce(nullif(left(btrim(p_label), 80), ''), v_inv.label);

    INSERT INTO device(profile, login, ip, pub, reserve, revoked, confirmed, label, enrolled_at)
    VALUES (v_profile, v_inv.login, v_ip, p_pub, false, NULL, false, v_label, now());

    UPDATE vpn_invite
    SET used_at = now(), device_profile = v_profile
    WHERE id = v_inv.id;

    INSERT INTO security_log.audit(org, actor, action, object)
    VALUES (v_inv.org, v_inv.login, 'Выдан VPN-ключ устройства', v_profile || ' (' || v_label || ')');

    RETURN jsonb_build_object(
        'profile', v_profile,
        'ip', v_ip,
        'org', v_inv.org,
        'login', v_inv.login,
        'label', v_label
    );
END $$;

REVOKE ALL ON FUNCTION public.consume_vpn_invite(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_vpn_invite(text, text, text) TO portal_web;

-- Counterparty notification tables stay strictly tenant-isolated under RLS.
DO $$
DECLARE
    tab text;
BEGIN
    FOREACH tab IN ARRAY ARRAY[
        'counterparty','employee_counterparty','counterparty_notice'
    ] LOOP
        EXECUTE format('GRANT SELECT,INSERT,UPDATE ON public.%I TO portal_web',tab);
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tab);
        EXECUTE format('DROP POLICY IF EXISTS tenant ON public.%I',tab);
        EXECUTE format('CREATE POLICY tenant ON public.%I TO portal_web
          USING (org=current_setting(''sever.org'',true) OR current_setting(''sever.scope'',true)=''all'')
          WITH CHECK (org=current_setting(''sever.org'',true))',tab);
    END LOOP;
END $$;

-- 48-hour portal notifications (strictly tenant-isolated under RLS).
GRANT SELECT, INSERT, DELETE ON public.portal_notice TO portal_web;
ALTER TABLE public.portal_notice ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant ON public.portal_notice;
CREATE POLICY tenant ON public.portal_notice TO portal_web
  USING (org=current_setting('sever.org',true) OR current_setting('sever.scope',true)='all')
  WITH CHECK (org=current_setting('sever.org',true));
GRANT SELECT, INSERT, DELETE ON public.portal_notice_read TO portal_web;

-- HR documents, PD change requests, and authority catalog (strictly tenant-isolated under RLS).
DO $$
DECLARE
    tab text;
BEGIN
    FOREACH tab IN ARRAY ARRAY[
        'hr_document','pd_change_request','authority_catalog'
    ] LOOP
        EXECUTE format('GRANT SELECT,INSERT,UPDATE ON public.%I TO portal_web',tab);
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tab);
        EXECUTE format('DROP POLICY IF EXISTS tenant ON public.%I',tab);
        EXECUTE format('CREATE POLICY tenant ON public.%I TO portal_web
          USING (org=current_setting(''sever.org'',true) OR current_setting(''sever.scope'',true)=''all'')
          WITH CHECK (org=current_setting(''sever.org'',true))',tab);
    END LOOP;
END $$;

-- Idempotent backfill of active employee assignments (never reactivates fired/suspended staff).
INSERT INTO public.employee_assignment(
    id, org, person, dept, job, manager_id, service_role, basis,
    valid_from, is_primary, status, version
)
SELECT
    'asg-' || e.org || '-' || e.id,
    e.org, e.id, e.dept, e.job, e.manager_id, e.role, 'Текущая карточка сотрудника',
    current_date, true, 'active', 1
FROM public.employee e
WHERE e.active AND e.status = 'active' AND (e.fired IS NULL OR e.fired > now())
ON CONFLICT (id) DO NOTHING;

-- Employee assignments, personal cards, scans, and HR change requests (strictly tenant-isolated under RLS).
DO $$
DECLARE
    tab text;
BEGIN
    FOREACH tab IN ARRAY ARRAY[
        'employee_assignment','personal_card_request','personal_card_scan',
        'hr_change_request','hr_change_doc'
    ] LOOP
        EXECUTE format('GRANT SELECT,INSERT,UPDATE ON public.%I TO portal_web',tab);
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tab);
        EXECUTE format('DROP POLICY IF EXISTS tenant ON public.%I',tab);
        EXECUTE format('CREATE POLICY tenant ON public.%I TO portal_web
          USING (org=current_setting(''sever.org'',true) OR current_setting(''sever.scope'',true)=''all'')
          WITH CHECK (org=current_setting(''sever.org'',true))',tab);
    END LOOP;
END $$;

-- Leave requests stay strictly tenant-isolated under RLS.
GRANT SELECT, INSERT, UPDATE ON public.leave_request TO portal_web;
ALTER TABLE public.leave_request ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant ON public.leave_request;
CREATE POLICY tenant ON public.leave_request TO portal_web
  USING (org=current_setting('sever.org',true) OR current_setting('sever.scope',true)='all')
  WITH CHECK (org=current_setting('sever.org',true));

-- Pre-auth VPN enrollment rate limiter (no tenant RLS because redemption runs before auth).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.enroll_rate_limit TO portal_web;
