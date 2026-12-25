CREATE TABLE IF NOT EXISTS org(
 id text primary key, title text unique, city text, online boolean default true
);
CREATE TABLE IF NOT EXISTS account(login text primary key, subject text unique);
CREATE TABLE IF NOT EXISTS device(
 profile text primary key,login text references account,ip text unique,pub text unique,
 revoked timestamptz,confirmed boolean default false,checked timestamptz
);
CREATE TABLE IF NOT EXISTS employee(
 id text primary key default gen_random_uuid()::text, org text not null references org,
 login text references account,name text not null,number text not null,job text not null,dept text not null,
 role text not null default 'employee',inn text not null,snils text not null,
 cert date, can_sign boolean not null default false, active boolean not null default true,
 fired timestamptz, order_no text, version int default 1,
 unique(org,number),unique(org,login),unique(org,order_no),unique(org,id)
);
CREATE OR REPLACE VIEW employed AS SELECT * FROM employee WHERE active AND (fired IS NULL OR fired>now());
CREATE TABLE IF NOT EXISTS session(
 token text primary key, profile text references device,app text, issued timestamptz default now(), seen timestamptz default now(),csrf text
);
CREATE TABLE IF NOT EXISTS challenge(
 state text primary key, verifier text,profile text references device,app text,created timestamptz default now()
);
CREATE TABLE IF NOT EXISTS power(
 id text primary key default gen_random_uuid()::text,org text not null, person text not null, foreign key(org,person) references employee(org,id),
 scope text not null, until_date date not null, status text not null default 'draft',
 xml text not null, signature text, receipt text, issued_by text, version int default 1,created timestamptz default now()
);
CREATE TABLE IF NOT EXISTS operation(
 id text primary key default gen_random_uuid()::text, org text references org,kind text, object text,
 due timestamptz default now()+interval '4 seconds',done timestamptz, result text, tries int default 0
);
CREATE TABLE IF NOT EXISTS seal(
 id text primary key,org text not null references org,label text,person text,foreign key(org,person) references employee(org,id),
 lost boolean default false
);
CREATE TABLE IF NOT EXISTS act(
 id text primary key default gen_random_uuid()::text,org text,seal text references seal,person text references employee,
 kind text,actor text,created timestamptz default now()
);
CREATE TABLE IF NOT EXISTS request(
 id text primary key default gen_random_uuid()::text,org text not null,person text not null,foreign key(org,person) references employee(org,id),
 resource text,reason text,until_date date,status text default 'security',director text,security text,comment text,created timestamptz default now()
);
CREATE TABLE IF NOT EXISTS dismissal(
 id text primary key default gen_random_uuid()::text,org text,person text unique references employee,actor text,reason text,created timestamptz default now()
);
CREATE TABLE IF NOT EXISTS task(
 id text primary key default gen_random_uuid()::text,org text,person text references employee,kind text, object text, closed timestamptz, unique(org,kind,object,person)
);
-- Provisioned by the privileged migration. Refuse an unprotected or missing journal.
DO $$
BEGIN
    IF NOT has_column_privilege('security_log.audit','actor','INSERT')
       OR NOT has_table_privilege('security_log.audit','SELECT')
       OR has_table_privilege('security_log.audit','DELETE,TRUNCATE')
       OR has_any_column_privilege('security_log.audit','UPDATE')
       OR has_schema_privilege('security_log','CREATE') THEN
        RAISE EXCEPTION 'Invalid audit privileges';
    END IF;
END $$;
CREATE TABLE IF NOT EXISTS commands(
 actor text,key text,hash text,reply jsonb,primary key(actor,key)
);
CREATE TABLE IF NOT EXISTS shipment(
 id text primary key,stage int default 0, stock int default 64,received int,act text,signer text,power text,checked_by text
);
CREATE TABLE IF NOT EXISTS ticket(
 id text primary key default gen_random_uuid()::text,org text,person text references employee,subject text,kind text,
 created timestamptz default now(),result text,assignee text
);
CREATE TABLE IF NOT EXISTS equipment(
 id text primary key,org text,person text references employee,label text
);
CREATE TABLE IF NOT EXISTS seed(version int primary key);
CREATE TABLE IF NOT EXISTS mandate_request(
 id text primary key default gen_random_uuid()::text,org text,person text,foreign key(org,person) references employee(org,id),
 scope text not null,reason text not null,until_date date not null,stage text not null default 'legal',
 created timestamptz default now(),operator text,counsel text,revision int not null default 1,comment text,power text unique references power
);

-- A document lives in one company. An ELMA assignment is independent of
-- general application access and of the authority granted by a power.
CREATE TABLE IF NOT EXISTS elma_document (
    org text NOT NULL REFERENCES org,
    kind text NOT NULL CHECK (kind IN ('contract', 'approval')),
    title text NOT NULL,
    body text NOT NULL,
    author text NOT NULL,
    reviewer text,
    approved_at timestamptz,
    PRIMARY KEY (org, kind),
    FOREIGN KEY (org,author) REFERENCES employee(org,id),
    FOREIGN KEY (org,reviewer) REFERENCES employee(org,id),
    CHECK (reviewer IS DISTINCT FROM author),
    CHECK (approved_at IS NULL OR reviewer IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS granted_requests ON request(org,person,resource,until_date)
    WHERE status='granted';
CREATE INDEX IF NOT EXISTS active_powers ON power(org,person,scope,until_date)
    WHERE status='active';

-- Only current appointments appear. A grant opens the contract for reading.
-- Signing also requires a valid personal certificate and matching active power.
ALTER TABLE elma_document ADD COLUMN IF NOT EXISTS reviewer_revoked_at timestamptz;
ALTER TABLE org ADD COLUMN IF NOT EXISTS fns_mode text NOT NULL DEFAULT 'online'
    CHECK (fns_mode IN ('online','offline','lost'));
ALTER TABLE org ADD COLUMN IF NOT EXISTS code text UNIQUE;
ALTER TABLE org ADD COLUMN IF NOT EXISTS hq text;
ALTER TABLE org ADD COLUMN IF NOT EXISTS activity text;
ALTER TABLE org ADD COLUMN IF NOT EXISTS has_warehouse boolean NOT NULL DEFAULT false;
ALTER TABLE org ADD COLUMN IF NOT EXISTS can_finish_shipment boolean NOT NULL DEFAULT false;
ALTER TABLE org ADD COLUMN IF NOT EXISTS dataset text NOT NULL DEFAULT 'demo';

-- Corporate ownership is modeled separately from data access and signing rights.
CREATE TABLE IF NOT EXISTS org_owner (
    company text NOT NULL REFERENCES org(id),
    owner text REFERENCES org(id) CHECK (owner <> company),
    external_owner text CHECK (btrim(external_owner) <> ''),
    percent numeric NOT NULL CHECK (percent > 0 AND percent <= 100),
    CHECK ((owner IS NULL) <> (external_owner IS NULL)),
    UNIQUE NULLS NOT DISTINCT (company, owner)
);

-- Explicit mandate-handling link between a client company and a specific legal
-- department in another legal entity. Grants scoped mandate review only.
CREATE TABLE IF NOT EXISTS legal_client_link (
    org text NOT NULL REFERENCES org(id),
    legal_org text NOT NULL REFERENCES org(id),
    legal_department text NOT NULL CHECK (btrim(legal_department) <> ''),
    enabled boolean NOT NULL DEFAULT true,
    basis text NOT NULL,
    subject text,
    exclusions text,
    PRIMARY KEY (org, legal_org, legal_department)
);

-- Optional requisites for datasets without source INN/SNILS (never fabricate real IDs).
ALTER TABLE employee ALTER COLUMN inn DROP NOT NULL;
ALTER TABLE employee ALTER COLUMN snils DROP NOT NULL;
ALTER TABLE employee ADD COLUMN IF NOT EXISTS city text;
ALTER TABLE employee ADD COLUMN IF NOT EXISTS manager_id text;
ALTER TABLE employee ADD COLUMN IF NOT EXISTS requisites_status text NOT NULL DEFAULT 'present';
ALTER TABLE employee DROP CONSTRAINT IF EXISTS employee_requisites_status_check;
ALTER TABLE employee ADD CONSTRAINT employee_requisites_status_check
    CHECK (requisites_status IN ('present','missing_source','synthetic_demo'));
ALTER TABLE employee ADD COLUMN IF NOT EXISTS source_page int;
ALTER TABLE employee ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
ALTER TABLE employee DROP CONSTRAINT IF EXISTS employee_status_check;
ALTER TABLE employee ADD CONSTRAINT employee_status_check
    CHECK (status IN ('active','suspended','fired'));
ALTER TABLE employee ADD COLUMN IF NOT EXISTS leave_reason text;
ALTER TABLE employee ADD COLUMN IF NOT EXISTS leave_until date;
UPDATE employee SET status = 'fired' WHERE NOT active AND status <> 'fired';
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employee_manager_fk') THEN
        ALTER TABLE employee ADD CONSTRAINT employee_manager_fk
            FOREIGN KEY (org, manager_id) REFERENCES employee(org, id);
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS employee_org_name ON employee(org, name, id);
CREATE INDEX IF NOT EXISTS employee_org_number ON employee(org, number, id);
CREATE INDEX IF NOT EXISTS employee_org_dept ON employee(org, dept, id);
CREATE INDEX IF NOT EXISTS employee_org_city ON employee(org, city, id);
CREATE INDEX IF NOT EXISTS employee_org_manager ON employee(org, manager_id);
CREATE INDEX IF NOT EXISTS employee_org_active_name ON employee(org, active, name, id);
CREATE INDEX IF NOT EXISTS employee_org_status ON employee(org, status, name, id);

ALTER TABLE session ADD COLUMN IF NOT EXISTS confirmed_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE challenge ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'login';
ALTER TABLE challenge ADD COLUMN IF NOT EXISTS session_token text;

ALTER TABLE mandate_request ADD COLUMN IF NOT EXISTS counsel_org text REFERENCES org(id);
ALTER TABLE mandate_request ADD COLUMN IF NOT EXISTS counsel_dept text;
ALTER TABLE mandate_request ADD COLUMN IF NOT EXISTS exclusions text;

-- Recreate employed view so newly added columns (city, manager_id, requisites_status)
-- are exposed and suspended employees (maternity/long leave) are excluded from live access.
DROP VIEW IF EXISTS elma_rights;
DROP VIEW IF EXISTS authorized_device;
DROP VIEW IF EXISTS employee_supervisor;
DROP VIEW IF EXISTS employed;
CREATE VIEW employed AS
  SELECT * FROM employee
   WHERE active AND status = 'active' AND (fired IS NULL OR fired > now());

CREATE OR REPLACE VIEW elma_rights AS
SELECT e.org,e.id AS person,d.kind,d.title,d.body,d.approved_at,
       CASE WHEN d.kind='contract' AND e.cert>=current_date THEN (
           SELECT p.id FROM power p
            WHERE p.org=e.org AND p.person=e.id AND p.scope='Договоры поставки'
              AND p.status='active' AND p.until_date>=current_date AND p.receipt IS NOT NULL
              AND EXISTS(SELECT FROM org g WHERE g.id=e.org AND g.fns_mode='online' AND g.online)
              AND NOT EXISTS(SELECT FROM operation o WHERE o.object=p.id AND o.done IS NULL)
            ORDER BY p.created DESC, p.id LIMIT 1
       ) END AS signing_power
  FROM employed e JOIN elma_document d ON d.org=e.org
 WHERE (d.kind='approval' AND d.reviewer_revoked_at IS NULL AND d.reviewer=e.id AND d.author<>e.id)
    OR (d.kind='contract' AND (e.can_sign OR EXISTS (
        SELECT FROM request r
         WHERE r.org=e.org AND r.person=e.id AND r.resource='contract'
           AND r.status='granted' AND r.until_date>=current_date
    )));

-- Keep every order, including scheduled orders cancelled before they took effect.
ALTER TABLE dismissal DROP CONSTRAINT IF EXISTS dismissal_person_key;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS order_no text;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS effective timestamptz;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS cancelled timestamptz;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS cancelled_by text;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS cancel_reason text;
UPDATE dismissal d SET order_no=e.order_no, effective=e.fired
  FROM employee e WHERE e.id=d.person AND d.effective IS NULL;
ALTER TABLE dismissal ALTER COLUMN order_no SET NOT NULL;
ALTER TABLE dismissal ALTER COLUMN effective SET NOT NULL;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS corrected timestamptz;
DROP INDEX IF EXISTS dismissal_open;
CREATE UNIQUE INDEX IF NOT EXISTS dismissal_current ON dismissal(person)
    WHERE cancelled IS NULL AND corrected IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS dismissal_order ON dismissal(org,order_no);

ALTER TABLE device ADD COLUMN IF NOT EXISTS reserve boolean NOT NULL DEFAULT false;
CREATE OR REPLACE VIEW authorized_device AS
SELECT d.* FROM device d
 WHERE d.revoked IS NULL AND NOT d.reserve AND d.confirmed AND d.checked > now()-interval '10 seconds'
   AND EXISTS(SELECT FROM employed e WHERE e.login=d.login);
CREATE INDEX IF NOT EXISTS current_employee_login ON employee(login) WHERE active;

-- Each dismissal has its own tasks and notification, including a second
-- dismissal after a corrected order. Past returns do not close future tasks.
ALTER TABLE task ADD COLUMN IF NOT EXISTS case_id text REFERENCES dismissal(id);
ALTER TABLE operation ADD COLUMN IF NOT EXISTS case_id text REFERENCES dismissal(id);
UPDATE task t SET case_id=c.id FROM dismissal c WHERE t.case_id IS NULL
    AND t.person=c.person AND c.cancelled IS NULL AND c.corrected IS NULL;
UPDATE operation o SET case_id=c.id FROM dismissal c WHERE o.kind='mail' AND o.case_id IS NULL
    AND o.object=c.person AND c.cancelled IS NULL AND c.corrected IS NULL;
ALTER TABLE task DROP CONSTRAINT IF EXISTS task_org_kind_object_person_key;
CREATE UNIQUE INDEX IF NOT EXISTS task_per_case ON task(case_id,kind,object);
CREATE UNIQUE INDEX IF NOT EXISTS mail_per_case ON operation(case_id) WHERE kind='mail';

CREATE TABLE IF NOT EXISTS correction (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org text NOT NULL REFERENCES org,
    case_id text NOT NULL REFERENCES dismissal,
    number text NOT NULL, reason text NOT NULL,
    submitted_by text NOT NULL REFERENCES account(login),
    created timestamptz NOT NULL DEFAULT now(),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    reviewer text REFERENCES account(login), comment text,
    reviewed timestamptz, replacement_profile text REFERENCES device(profile),
    CHECK (reviewer IS DISTINCT FROM submitted_by),
    UNIQUE (org,number)
);
CREATE UNIQUE INDEX IF NOT EXISTS correction_per_case ON correction(case_id)
    WHERE status IN ('pending','approved');

CREATE TABLE IF NOT EXISTS mandate_return (
    mandate text REFERENCES mandate_request(id),
    revision int,
    org text NOT NULL REFERENCES org,
    reviewer text NOT NULL REFERENCES account(login),
    comment text NOT NULL,
    previous_version jsonb NOT NULL,
    created timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (mandate,revision)
);

-- An initial request and any resubmission go straight to the company lawyer.
ALTER TABLE mandate_request ALTER COLUMN stage SET DEFAULT 'legal';
UPDATE mandate_request SET stage='legal',operator=NULL,counsel=NULL,revision=revision+1
    WHERE stage IN ('support','ready') AND power IS NULL;

ALTER TABLE operation ADD COLUMN IF NOT EXISTS created timestamptz NOT NULL DEFAULT now();
ALTER TABLE operation ADD COLUMN IF NOT EXISTS sync_status text NOT NULL DEFAULT 'pending';
ALTER TABLE operation DROP CONSTRAINT IF EXISTS operation_sync_status_check;
ALTER TABLE operation ADD CONSTRAINT operation_sync_status_check
    CHECK(sync_status IN ('pending','offline','lost','confirmed','cancelled'));
UPDATE operation SET sync_status='confirmed', tries=greatest(tries,1)
    WHERE kind IN ('sign','revoke') AND done IS NOT NULL AND sync_status='pending';
CREATE UNIQUE INDEX IF NOT EXISTS fns_pending_by_power ON operation(org,object)
    WHERE done IS NULL AND kind IN ('sign','revoke');
CREATE INDEX IF NOT EXISTS fns_due ON operation(due)
    WHERE done IS NULL AND kind IN ('sign','revoke');
CREATE INDEX IF NOT EXISTS fns_history ON operation(org,object,created DESC)
    WHERE kind IN ('sign','revoke');
-- The simulator keeps its own durable record. A lost response does not imply
-- failure of the original request, so check by operation_id before any resend.
CREATE TABLE IF NOT EXISTS fns_receipt (
    operation_id text PRIMARY KEY REFERENCES operation(id),
    org text NOT NULL REFERENCES org,
    power text NOT NULL REFERENCES power(id),
    kind text NOT NULL CHECK(kind IN ('sign','revoke')),
    result text NOT NULL,
    accepted timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS fns_incident (
    operation_id text PRIMARY KEY REFERENCES operation(id),
    cause text NOT NULL, opened timestamptz NOT NULL DEFAULT now(), resolved timestamptz
);

CREATE TABLE IF NOT EXISTS backup_report(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 created timestamptz NOT NULL DEFAULT now(),
 bytes bigint NOT NULL, verified boolean NOT NULL
);
-- Contacts are demo-only and never enter the employee API or audit.
CREATE TABLE IF NOT EXISTS notice_contact(
 person text PRIMARY KEY REFERENCES employee(id), mailbox text NOT NULL,
 verified_at timestamptz NOT NULL, disabled_at timestamptz
);
ALTER TABLE notice_contact DROP CONSTRAINT IF EXISTS notice_contact_mailbox_check;
ALTER TABLE notice_contact ADD CONSTRAINT notice_contact_mailbox_check
    CHECK (btrim(mailbox) <> '' AND length(mailbox) <= 120 AND mailbox ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');
ALTER TABLE notice_contact ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE notice_contact DROP CONSTRAINT IF EXISTS notice_contact_phone_check;
ALTER TABLE notice_contact ADD CONSTRAINT notice_contact_phone_check
    CHECK (phone IS NULL OR phone ~ '^\+?[0-9\s\-\(\)]{7,20}$');
ALTER TABLE operation ADD COLUMN IF NOT EXISTS handed_at timestamptz;
ALTER TABLE operation ADD COLUMN IF NOT EXISTS handed_by text REFERENCES account(login);
ALTER TABLE operation ADD COLUMN IF NOT EXISTS handover_ref text;
CREATE INDEX IF NOT EXISTS mail_due ON operation(due) WHERE kind='mail' AND done IS NULL;

-- Zero-knowledge WireGuard device enrollment (one-time invite codes).
ALTER TABLE device ADD COLUMN IF NOT EXISTS label text;
ALTER TABLE device ADD COLUMN IF NOT EXISTS enrolled_at timestamptz;
CREATE TABLE IF NOT EXISTS vpn_invite(
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    org text NOT NULL REFERENCES org(id),
    login text NOT NULL REFERENCES account(login),
    code_hash text NOT NULL UNIQUE,
    label text NOT NULL,
    created_by text NOT NULL REFERENCES account(login),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    used_at timestamptz,
    revoked_at timestamptz,
    device_profile text REFERENCES device(profile)
);
CREATE INDEX IF NOT EXISTS vpn_invite_org_created ON vpn_invite(org, created_at DESC);

-- Civil Code Art. 189 counterparty notification workflow on dismissal/revocation.
-- Notifications target ONLY counterparties explicitly linked to the departing employee,
-- executed by the client's dedicated legal team (never HR or generic broadcast).
CREATE TABLE IF NOT EXISTS counterparty(
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    org text NOT NULL REFERENCES org(id),
    name text NOT NULL,
    inn_masked text,
    contact_email text,
    phone text,
    criticality text NOT NULL DEFAULT 'normal' CHECK (criticality IN ('high', 'normal')),
    contract_ref text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS counterparty_org ON counterparty(org, criticality);

CREATE TABLE IF NOT EXISTS employee_counterparty(
    org text NOT NULL REFERENCES org(id),
    person text NOT NULL,
    counterparty_id text NOT NULL REFERENCES counterparty(id) ON DELETE CASCADE,
    basis text,
    PRIMARY KEY (org, person, counterparty_id),
    FOREIGN KEY (org, person) REFERENCES employee(org, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS counterparty_notice(
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    org text NOT NULL REFERENCES org(id),
    case_id text NOT NULL REFERENCES dismissal(id) ON DELETE CASCADE,
    power_id text REFERENCES power(id) ON DELETE SET NULL,
    counterparty_id text NOT NULL REFERENCES counterparty(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'confirmed', 'skipped')),
    channel text CHECK (channel IN ('email', 'sms', 'edo', 'letter')),
    notified_by text REFERENCES account(login),
    notified_at timestamptz,
    evidence_ref text,
    delivery_note text,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (case_id, counterparty_id)
);
CREATE INDEX IF NOT EXISTS counterparty_notice_org_case ON counterparty_notice(org, case_id);

-- Seal type & serial number for multi-copy tracking.
ALTER TABLE seal ADD COLUMN IF NOT EXISTS seal_type text;
ALTER TABLE seal ADD COLUMN IF NOT EXISTS serial_no text;

-- Remove director from access request workflow.
ALTER TABLE request ALTER COLUMN status SET DEFAULT 'security';
UPDATE request SET status='security' WHERE status='director';

-- Security confirmation of completed dismissal tasks.
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS security_confirmed_at timestamptz;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS security_confirmed_by text;

-- 48-hour forum-style portal notifications.
CREATE TABLE IF NOT EXISTS portal_notice(
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org text NOT NULL REFERENCES org(id),
    recipient_person text REFERENCES employee(id),
    recipient_role text,
    title text NOT NULL,
    body text NOT NULL,
    kind text NOT NULL DEFAULT 'info',
    link_tab text,
    link_id text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS portal_notice_org_created ON portal_notice(org, created_at DESC);
CREATE TABLE IF NOT EXISTS portal_notice_read(
    login text NOT NULL REFERENCES account(login),
    notice_id bigint NOT NULL REFERENCES portal_notice(id) ON DELETE CASCADE,
    read_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (login, notice_id)
);

-- Two-stage dismissal with Director confirmation.
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS director_approved_at timestamptz;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS director_approved_by text;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS director_rejected_at timestamptz;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS director_rejected_by text;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS director_reject_reason text;
UPDATE dismissal SET director_approved_at = created, director_approved_by = 'legacy'
 WHERE director_approved_at IS NULL AND cancelled IS NULL;

-- Track who submitted each mandate request (supports HR/director filing on behalf of employees).
ALTER TABLE mandate_request ADD COLUMN IF NOT EXISTS submitted_by text;
ALTER TABLE mandate_request ADD COLUMN IF NOT EXISTS submitted_role text;
UPDATE mandate_request m
   SET submitted_by = e.login,
       submitted_role = e.role
  FROM employee e
 WHERE e.org = m.org AND e.id = m.person AND m.submitted_by IS NULL;

-- MChD Manager approval stage (items 2, 4).
ALTER TABLE mandate_request ADD COLUMN IF NOT EXISTS dept_manager text;
ALTER TABLE mandate_request ADD COLUMN IF NOT EXISTS manager_note text;
ALTER TABLE mandate_request ADD COLUMN IF NOT EXISTS manager_decided_at timestamptz;
ALTER TABLE mandate_request ADD COLUMN IF NOT EXISTS manager_comment text;

-- Physical seals custody & 4-step return (item 6).
ALTER TABLE seal ADD COLUMN IF NOT EXISTS custody_status text NOT NULL DEFAULT 'legal';
ALTER TABLE seal DROP CONSTRAINT IF EXISTS seal_custody_status_check;
ALTER TABLE seal ADD CONSTRAINT seal_custody_status_check
    CHECK (custody_status IN ('legal','issued','returned_hr','missing','lost'));
ALTER TABLE seal ADD COLUMN IF NOT EXISTS requested_by text;
ALTER TABLE seal ADD COLUMN IF NOT EXISTS requested_at timestamptz;
ALTER TABLE seal ADD COLUMN IF NOT EXISTS received_hr_at timestamptz;
ALTER TABLE seal ADD COLUMN IF NOT EXISTS received_hr_by text;
ALTER TABLE seal ADD COLUMN IF NOT EXISTS legal_confirmed_at timestamptz;
ALTER TABLE seal ADD COLUMN IF NOT EXISTS legal_confirmed_by text;
ALTER TABLE seal ADD COLUMN IF NOT EXISTS discrepancy_note text;
UPDATE seal SET custody_status='issued' WHERE person IS NOT NULL AND NOT lost AND custody_status='legal';
UPDATE seal SET custody_status='lost' WHERE lost AND custody_status<>'lost';

-- Power renewal confirmation for HR MChDs (item 7).
ALTER TABLE power ADD COLUMN IF NOT EXISTS renewal_confirmed_at timestamptz;
ALTER TABLE power ADD COLUMN IF NOT EXISTS renewal_confirmed_by text;

-- Dismissal T-8 fields (item 12).
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS form_type text NOT NULL DEFAULT 'Т-8';
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS ack_status text NOT NULL DEFAULT 'pending';
ALTER TABLE dismissal DROP CONSTRAINT IF EXISTS dismissal_ack_status_check;
ALTER TABLE dismissal ADD CONSTRAINT dismissal_ack_status_check
    CHECK (ack_status IN ('pending','acknowledged','refused','impossible'));
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS ack_note text;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS ack_at timestamptz;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS order_scan_ref text;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS original_location text;
ALTER TABLE dismissal ADD COLUMN IF NOT EXISTS paper_powers_returned boolean NOT NULL DEFAULT false;

-- HR documents / КЭДО metadata & safe file references (items 5, 8, 10, 12).
CREATE TABLE IF NOT EXISTS hr_document(
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    org text NOT NULL REFERENCES org(id),
    person text,
    category text NOT NULL CHECK (category IN ('hire_scan','employment_contract','pd_change','dismissal_order','unit_disband_order','order','other')),
    title text NOT NULL,
    doc_number text,
    file_name text,
    storage_location text,
    status text NOT NULL DEFAULT 'draft',
    employee_signed_at timestamptz,
    employer_signed_at timestamptz,
    employer_signer text,
    verified_by text,
    verified_at timestamptz,
    note text,
    created_by text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_document_org_cat ON hr_document(org, category, created_at DESC);

-- Personal data change requests & АДВ-2 tracking (item 9).
CREATE TABLE IF NOT EXISTS pd_change_request(
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    org text NOT NULL REFERENCES org(id),
    person text NOT NULL REFERENCES employee(id),
    field_name text NOT NULL,
    new_value text NOT NULL,
    reason text NOT NULL,
    scan_ref text,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','clarify','approved','rejected')),
    hr_comment text,
    adv2_required boolean NOT NULL DEFAULT false,
    adv2_status text CHECK (adv2_status IN ('none','submitted','done')),
    adv2_note text,
    reviewed_by text,
    reviewed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pd_change_org_created ON pd_change_request(org, created_at DESC);

-- Authority catalog proposed by Legal, approved by Director (item 11).
CREATE TABLE IF NOT EXISTS authority_catalog(
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    org text NOT NULL REFERENCES org(id),
    title text NOT NULL,
    scope text NOT NULL,
    allowed_actions text,
    doc_categories text,
    exclusions text,
    basis text,
    status text NOT NULL DEFAULT 'pending_director' CHECK (status IN ('pending_director','active','rejected')),
    proposed_by text,
    approved_by text,
    approved_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS authority_catalog_org_status ON authority_catalog(org, status, created_at DESC);

-- Verified personal card fields (never exposed to foreign roles or legal_client_view).
ALTER TABLE employee ADD COLUMN IF NOT EXISTS passport_data jsonb;
ALTER TABLE employee ADD COLUMN IF NOT EXISTS pd_verified_at timestamptz;
ALTER TABLE employee ADD COLUMN IF NOT EXISTS pd_verified_by text;

-- Active/scheduled/ended employment assignments (supports multi-job & cross-org moves).
CREATE TABLE IF NOT EXISTS employee_assignment(
    id text PRIMARY KEY,
    org text NOT NULL REFERENCES org(id),
    person text NOT NULL,
    dept text NOT NULL,
    job text NOT NULL,
    manager_id text,
    service_role text NOT NULL DEFAULT 'employee',
    basis text,
    valid_from date NOT NULL DEFAULT current_date,
    valid_to date,
    is_primary boolean NOT NULL DEFAULT false,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended','scheduled')),
    version int NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (org, person) REFERENCES employee(org, id)
);
CREATE INDEX IF NOT EXISTS employee_assignment_org_person ON employee_assignment(org, person, status);

-- Personal card fill/update requests (passport / SNILS / INN) with versioned history.
CREATE TABLE IF NOT EXISTS personal_card_request(
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    org text NOT NULL REFERENCES org(id),
    person text NOT NULL,
    applicant_login text NOT NULL,
    req_number text NOT NULL,
    version int NOT NULL DEFAULT 1,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','rejected','accepted')),
    blocks jsonb NOT NULL DEFAULT '{}'::jsonb,
    rejected_blocks jsonb NOT NULL DEFAULT '{}'::jsonb,
    hr_comment text,
    reviewed_by text,
    reviewed_at timestamptz,
    submitted_at timestamptz,
    history jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (org, person) REFERENCES employee(org, id),
    UNIQUE (org, req_number)
);
CREATE INDEX IF NOT EXISTS personal_card_request_org_status ON personal_card_request(org, status, created_at DESC);
CREATE INDEX IF NOT EXISTS personal_card_request_org_login ON personal_card_request(org, applicant_login, created_at DESC);

-- Versioned binary scans attached to a specific personal card block (max 2 MiB each).
CREATE TABLE IF NOT EXISTS personal_card_scan(
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    org text NOT NULL REFERENCES org(id),
    request_id text NOT NULL REFERENCES personal_card_request(id) ON DELETE CASCADE,
    version int NOT NULL,
    block text NOT NULL CHECK (block IN ('passport','snils','inn')),
    file_name text NOT NULL,
    mime text NOT NULL CHECK (mime IN ('application/pdf','image/png','image/jpeg')),
    size_bytes int NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 2097152),
    content bytea NOT NULL CHECK (octet_length(content) > 0 AND octet_length(content) <= 2097152),
    uploaded_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS personal_card_scan_req_block ON personal_card_scan(org, request_id, block, version DESC);

-- HR change / transfer / secondary-job / cross-org requests (routes 1C/1P/2C/2P/3C/3P/4C/4P).
CREATE TABLE IF NOT EXISTS hr_change_request(
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    org text NOT NULL REFERENCES org(id),
    transfer_group_id text,
    op text NOT NULL CHECK (op IN ('transfer_org','change_job','add_job','add_org')),
    route_code text NOT NULL CHECK (route_code IN ('1C','1P','2C','2P','3C','3P','4C','4P')),
    applicant_person text NOT NULL,
    applicant_login text NOT NULL,
    applicant_role text NOT NULL,
    source_assignment_id text,
    target_org text NOT NULL REFERENCES org(id),
    target_dept text NOT NULL,
    target_job text NOT NULL,
    target_manager_id text,
    is_manager_role boolean NOT NULL DEFAULT false,
    effective_date date NOT NULL,
    end_date date,
    reason text NOT NULL,
    basis text,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN (
        'draft','submitted','manager_review','hr_processing',
        'awaiting_signatures','scheduled','applied','returned','rejected','cancelled'
    )),
    current_owner_role text NOT NULL DEFAULT 'employee',
    version int NOT NULL DEFAULT 1,
    summary jsonb NOT NULL DEFAULT '{}'::jsonb,
    history jsonb NOT NULL DEFAULT '[]'::jsonb,
    manager_decided_by text,
    manager_decided_at timestamptz,
    hr_decided_by text,
    hr_decided_at timestamptz,
    applied_at timestamptz,
    comment text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_change_request_org_status ON hr_change_request(org, status, created_at DESC);
CREATE INDEX IF NOT EXISTS hr_change_request_org_login ON hr_change_request(org, applicant_login, created_at DESC);
CREATE INDEX IF NOT EXISTS hr_change_request_group ON hr_change_request(transfer_group_id) WHERE transfer_group_id IS NOT NULL;

-- Documents attached to an HR change request (require both signatures before apply).
CREATE TABLE IF NOT EXISTS hr_change_doc(
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    org text NOT NULL REFERENCES org(id),
    request_id text NOT NULL REFERENCES hr_change_request(id) ON DELETE CASCADE,
    kind text NOT NULL,
    title text NOT NULL,
    doc_number text,
    version int NOT NULL DEFAULT 1,
    basis text,
    employee_signed_at timestamptz,
    employer_signed_at timestamptz,
    employer_signer text,
    ack_at timestamptz,
    scan_ref text,
    original_location text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_change_doc_org_req ON hr_change_doc(org, request_id, created_at ASC);

-- Power revoke request tracking (employee/manager asks legal to revoke an MChD).
ALTER TABLE power ADD COLUMN IF NOT EXISTS revoke_requested_at timestamptz;
ALTER TABLE power ADD COLUMN IF NOT EXISTS revoke_requested_by text;
ALTER TABLE power ADD COLUMN IF NOT EXISTS revoke_requested_reason text;

-- Employee leave requests (vacation / maternity / sick) with optional/required document scan.
CREATE TABLE IF NOT EXISTS leave_request(
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    org text NOT NULL REFERENCES org(id),
    person text NOT NULL REFERENCES employee(id),
    kind text NOT NULL CHECK (kind IN ('vacation','maternity','sick')),
    start_date date NOT NULL,
    end_date date NOT NULL,
    comment text,
    scan_name text,
    scan_mime text,
    scan_bytes bytea,
    scan_size int,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    hr_comment text,
    reviewed_by text,
    reviewed_at timestamptz,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS leave_request_org_created ON leave_request(org, created_at DESC);

-- Distributed rate limit for one-time VPN invite redemption (shared across API replicas).
CREATE TABLE IF NOT EXISTS enroll_rate_limit(
    key text PRIMARY KEY,
    attempts int NOT NULL,
    window_start timestamptz NOT NULL
);
