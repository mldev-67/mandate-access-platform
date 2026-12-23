#!/bin/sh
set -eu
umask 077
export PGCONNECT_TIMEOUT=4 PGOPTIONS='-c statement_timeout=15000'
sync_events() {
    # Never import a partial dump. Data travels as COPY bytes, never as SQL.
    PGPASSWORD="$AUDIT_READER_PASS" psql -Xq -w -v ON_ERROR_STOP=1 -h "${SOURCE_HOST:-db}" -U audit_reader -d "$SOURCE_DB" \
      -c 'COPY (SELECT id,org,actor,action,object,created FROM security_log.audit) TO STDOUT WITH (FORMAT binary)' \
      > /tmp/events.bin || return 1
    PGPASSWORD="$AUDIT_WRITER_PASS" psql -Xq -w -v ON_ERROR_STOP=1 -h archive -U audit_writer -d archive \
      -f /audit/sync.sql > /tmp/result || return 1
    grep -qx OK /tmp/result
}
while :; do
    if sync_events; then
        touch /tmp/ok
    else
        rm -f /tmp/ok
        echo 'Audit archive unavailable or history mismatch. Check archive.public.discrepancies.' >&2
    fi
    rm -f /tmp/events.bin /tmp/result
    sleep 5
done
