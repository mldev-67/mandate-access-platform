#!/bin/sh
set -eu
umask 077
export PGCONNECT_TIMEOUT=5
once() (
    set -eu
    base=/copies
    cd "$base"
    # No snapshot until migrations and fixtures have committed.
    psql -XqtA -v ON_ERROR_STOP=1 -c "select to_regclass('public.seed') is not null" | grep -qx t
    psql -XqtA -v ON_ERROR_STOP=1 -d identity -c "select to_regclass('public.realm') is not null" | grep -qx t
    psql -XqtA -v ON_ERROR_STOP=1 -c "select 1 from public.seed where version in (3,100) limit 1" | grep -qx 1
    psql -XqtA -v ON_ERROR_STOP=1 -d identity -c "select 1 from realm where name='sever'" | grep -qx 1
    stage=$(mktemp -d .pending.XXXXXXXX)
    trap 'rm -rf -- "$stage"' EXIT
    tag=$(date -u +%Y%m%dT%H%M%SZ)-${stage##*.}
    # Sessions must not become usable again after recovery.
    pg_dump --format=custom --exclude-table-data=public.session --exclude-table-data=public.challenge -f "$stage/portal.dump"
    pg_dump --format=custom -d identity -f "$stage/identity.dump"
    for db in portal identity; do
        pg_restore --exit-on-error --file=/dev/null "$stage/$db.dump"
    done
    (cd "$stage" && sha256sum *.dump > SHA256SUMS)
    bytes=$(wc -c "$stage/"*.dump | awk 'END{print $1}')
    mv "$stage" "$tag"
    psql -Xq -v ON_ERROR_STOP=1 -c "insert into public.backup_report(bytes,verified) values ($bytes,true)"
    echo "Snapshot $tag ($bytes bytes)"
    # Only the automatic local copies expire. Manually exported copies are independent.
    find . -maxdepth 1 -type d -name '20??????T??????Z-????????' -mtime +2 -exec rm -rf -- {} +
)
if [ "${1:-}" = once ]; then once; exit; fi
while :; do
    if sh /snapshot.sh once; then
        touch /tmp/ok
        sleep 600
    else
        sleep 15
    fi
done
