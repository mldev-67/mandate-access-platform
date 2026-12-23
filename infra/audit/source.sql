-- Runs once per Compose startup under the bootstrap account, never inside the API.
\getenv reader AUDIT_READER_PASS
BEGIN;
SET LOCAL search_path = pg_catalog;
SELECT pg_advisory_xact_lock(1511);
-- A database owner could drop the entire database from a second connection.
ALTER DATABASE :"DBNAME" OWNER TO postgres;
REVOKE CREATE ON DATABASE :"DBNAME" FROM portal, PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO portal;
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='audit_reader') THEN
        CREATE ROLE audit_reader LOGIN;
    END IF;
END $$;
ALTER ROLE audit_reader PASSWORD :'reader';

CREATE SCHEMA IF NOT EXISTS security_log AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA security_log FROM PUBLIC, portal, audit_reader;
GRANT USAGE ON SCHEMA security_log TO portal, audit_reader;
-- Preserve the original identity sequence, timestamps and IDs on upgrade.
DO $$
BEGIN
    IF to_regclass('security_log.audit') IS NULL AND to_regclass('public.audit') IS NOT NULL THEN
        ALTER TABLE public.audit SET SCHEMA security_log;
        ALTER TABLE security_log.audit OWNER TO postgres;
    END IF;
END $$;
CREATE TABLE IF NOT EXISTS security_log.audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org text NOT NULL, actor text NOT NULL, action text NOT NULL, object text NOT NULL,
    created timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE security_log.audit ALTER COLUMN created SET DEFAULT clock_timestamp();
CREATE INDEX IF NOT EXISTS audit_org_id ON security_log.audit(org,id DESC);
REVOKE ALL ON TABLE security_log.audit FROM PUBLIC, portal, audit_reader;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA security_log FROM PUBLIC, portal, audit_reader;
GRANT SELECT ON security_log.audit TO portal, audit_reader;
GRANT INSERT(org,actor,action,object) ON security_log.audit TO portal;
COMMIT;

\getenv backup_pass BACKUP_READER_PASS
BEGIN;
SET LOCAL search_path = pg_catalog;
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='backup_reader') THEN
        CREATE ROLE backup_reader LOGIN;
    END IF;
END $$;
ALTER ROLE backup_reader BYPASSRLS PASSWORD :'backup_pass';
GRANT pg_read_all_data TO backup_reader;
CREATE TABLE IF NOT EXISTS public.backup_report(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 created timestamptz NOT NULL DEFAULT now(),
 bytes bigint NOT NULL, verified boolean NOT NULL
);
GRANT INSERT(bytes,verified) ON public.backup_report TO backup_reader;
GRANT SELECT ON public.backup_report TO portal;
COMMIT;

\getenv runtime_pass RUNTIME_PASS
BEGIN;
SET LOCAL search_path = pg_catalog;
DO $$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='portal_web') THEN
   CREATE ROLE portal_web LOGIN NOSUPERUSER NOBYPASSRLS;
 END IF;
END $$;
ALTER ROLE portal_web PASSWORD :'runtime_pass';
GRANT USAGE ON SCHEMA public, security_log TO portal_web;
GRANT SELECT, INSERT(org,actor,action,object) ON security_log.audit TO portal_web;
GRANT SELECT ON public.backup_report TO portal_web;
COMMIT;
