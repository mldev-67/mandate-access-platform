#!/bin/sh
set -eu
umask 077
export PGCONNECT_TIMEOUT=4 PGOPTIONS='-c statement_timeout=15000'

FULL_INTERVAL="${AUDIT_FULL_SYNC_CYCLES:-720}"
case "$FULL_INTERVAL" in
    ''|0|*[!0-9]*) FULL_INTERVAL=720 ;;
esac

cycle=0
force_full=1

cleanup() {
    rm -f /tmp/events.bin /tmp/result /tmp/archive_state /tmp/source_state
}
trap cleanup EXIT INT TERM

is_int() {
    case "$1" in
        ''|-) return 1 ;;
        -*) case "${1#-}" in ''|*[!0-9]*) return 1 ;; esac ;;
        *[!0-9]*) return 1 ;;
    esac
}

psql_source() {
    PGPASSWORD="$AUDIT_READER_PASS" psql -Xq -w -v ON_ERROR_STOP=1 -h "${SOURCE_HOST:-db}" -U audit_reader -d "$SOURCE_DB" "$@"
}

psql_archive() {
    PGPASSWORD="$AUDIT_WRITER_PASS" psql -Xq -w -v ON_ERROR_STOP=1 -h archive -U audit_writer -d archive "$@"
}

sync_events() {
    mode=incremental
    if [ "$force_full" -eq 1 ] || [ "$cycle" -ge "$FULL_INTERVAL" ]; then
        mode=full
    fi

    if [ "$mode" = incremental ]; then
        psql_archive -At -F '|' -v source="$SOURCE_DB" <<'SQL' > /tmp/archive_state || return 1
SELECT count(*), COALESCE(max(id)::text, ''), EXISTS(SELECT FROM public.discrepancies WHERE source = :'source')::int
  FROM public.events
 WHERE source = :'source';
SQL
        IFS='|' read -r arch_count last_id has_incident < /tmp/archive_state || return 1
        if [ -z "${last_id:-}" ] || [ "${arch_count:-0}" = "0" ] || [ "${has_incident:-1}" != "0" ]; then
            mode=full
        elif ! is_int "$arch_count" || ! is_int "$last_id"; then
            return 1
        else
            # Detect deletions or late commits at or below last_id without dumping rows.
            psql_source -At -v last_id="$last_id" <<'SQL' > /tmp/source_state || return 1
SELECT count(*) FROM security_log.audit WHERE id <= :'last_id'::bigint;
SQL
            read -r src_count < /tmp/source_state || return 1
            if ! is_int "$src_count"; then
                return 1
            fi
            if [ "$src_count" != "$arch_count" ]; then
                mode=full
            fi
        fi
    fi

    # Never import a partial dump. Data travels as COPY bytes, never as SQL.
    if [ "$mode" = full ]; then
        psql_source \
          -c 'COPY (SELECT id,org,actor,action,object,created FROM security_log.audit ORDER BY id) TO STDOUT WITH (FORMAT binary)' \
          > /tmp/events.bin || return 1
    else
        psql_source -v last_id="$last_id" <<'SQL' > /tmp/events.bin || return 1
COPY (SELECT id,org,actor,action,object,created FROM security_log.audit WHERE id > :'last_id'::bigint ORDER BY id) TO STDOUT WITH (FORMAT binary);
SQL
    fi

    psql_archive -v mode="$mode" -f /audit/sync.sql > /tmp/result || return 1
    grep -qx OK /tmp/result || return 1

    if [ "$mode" = full ]; then
        cycle=0
        force_full=0
    else
        cycle=$((cycle + 1))
    fi
}

while :; do
    if sync_events; then
        touch /tmp/ok
    else
        rm -f /tmp/ok
        force_full=1
        echo 'Audit archive unavailable or history mismatch. Check archive.public.discrepancies.' >&2
    fi
    cleanup
    sleep 5
done
