#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
./run exec -T db psql -v ON_ERROR_STOP=1 -X -U portal_web -d "${SEVER_DB:-portal}" <<'SQL'
BEGIN;
DO $$
BEGIN
 IF EXISTS(SELECT FROM employee) OR EXISTS(SELECT FROM power) OR EXISTS(SELECT FROM work_file)
    OR EXISTS(SELECT FROM elma_rights)
    OR EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
    OR has_schema_privilege('public','CREATE') OR has_column_privilege('employed','inn','SELECT') THEN
    RAISE EXCEPTION 'Unscoped data or unexpected rights';
 END IF;
 PERFORM set_config('sever.org','10000000-0000-4000-8000-000000000001',true);
 IF NOT EXISTS(SELECT FROM employee WHERE id='anna1') OR EXISTS(SELECT FROM employee WHERE id='pavel2')
    OR EXISTS(SELECT FROM power WHERE person='pavel2')
    OR EXISTS(SELECT FROM department WHERE org<>current_setting('sever.org')) THEN
    RAISE EXCEPTION 'Wrong tenant';
 END IF;
 BEGIN
    INSERT INTO department(org,name) VALUES ('10000000-0000-4000-8000-000000000002','Проба');
    RAISE EXCEPTION 'Foreign department accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
DO $$ BEGIN IF EXISTS(SELECT FROM employee) THEN RAISE EXCEPTION 'Tenant retained'; END IF; END $$;
SQL
echo 'PASS unscoped read, cross-company read/write and transaction reset'
