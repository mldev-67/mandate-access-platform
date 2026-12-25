#!/bin/sh
# No committed changes, even when a privilege is granted by mistake.
set -eu
cd "$(dirname "$0")/../.."
check_table() {
  ./run exec -T "$1" psql -X -U "$2" -d "$3" -v ON_ERROR_STOP=1 -v target="$4" <<'SQL'
BEGIN;
SELECT set_config('test.target', :'target', true);
DO $$
DECLARE
    t regclass := current_setting('test.target')::regclass;
    cmd text;
BEGIN
    FOREACH cmd IN ARRAY ARRAY[
        'DELETE FROM %s WHERE false',
        'UPDATE %s SET actor = actor WHERE false',
        'TRUNCATE TABLE %s',
        'ALTER TABLE %s ADD COLUMN test_col integer',
        'DROP TABLE %s'
    ] LOOP
        BEGIN
            EXECUTE format(cmd, t);
            RAISE EXCEPTION 'Unexpected permission for % on %: %',current_user,t,cmd;
        EXCEPTION WHEN insufficient_privilege THEN
            NULL;
        END;
    END LOOP;
    IF has_database_privilege(current_database(), 'CREATE')
       OR has_column_privilege(t,CASE WHEN current_user='audit_writer' THEN 'archived_at' ELSE 'created' END,'INSERT')
       OR has_table_privilege(t,'TRIGGER')
       OR has_any_column_privilege(t,'UPDATE') THEN
        RAISE EXCEPTION 'Excessive privileges for % on %',current_user,t;
    END IF;
END $$;
ROLLBACK;
SQL
  echo "PASS $2 cannot delete, update, truncate, alter or drop $4"
}
check_table db portal "${SEVER_DB:-portal}" security_log.audit
check_table db portal_web "${SEVER_DB:-portal}" security_log.audit
check_table db audit_reader "${SEVER_DB:-portal}" security_log.audit
check_table archive audit_writer archive public.events
