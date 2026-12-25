\getenv source SOURCE_DB
\if :{?mode}
\else
    \set mode full
\endif
SELECT (:'mode' = 'full') AS is_full, (:'mode' = 'incremental') AS is_incremental \gset
\if :is_full
\elif :is_incremental
\else
    \echo 'Invalid sync mode.'
    \quit
\endif
BEGIN;
SET LOCAL search_path = pg_catalog;
CREATE TEMP TABLE snapshot (
    id bigint PRIMARY KEY, org text, actor text, action text, object text, created timestamptz
) ON COMMIT DROP;
\copy snapshot FROM '/tmp/events.bin' WITH (FORMAT binary)
INSERT INTO public.events(source,id,org,actor,action,object,created)
    SELECT :'source',s.* FROM snapshot s ON CONFLICT DO NOTHING;
\if :is_full
    -- Periodic full integrity comparison catches deletions, late commits, and edits.
    INSERT INTO public.discrepancies(source,id,kind)
        SELECT e.source,e.id,CASE WHEN s.id IS NULL THEN 'missing' ELSE 'changed' END
          FROM public.events e LEFT JOIN snapshot s USING(id)
         WHERE e.source=:'source' AND (s.id IS NULL OR
            (s.org,s.actor,s.action,s.object,s.created) IS DISTINCT FROM
            (e.org,e.actor,e.action,e.object,e.created))
        ON CONFLICT DO NOTHING;
\else
    -- Incremental tick: verify newly fetched rows against any already-archived IDs.
    INSERT INTO public.discrepancies(source,id,kind)
        SELECT e.source,e.id,'changed'
          FROM public.events e JOIN snapshot s USING(id)
         WHERE e.source=:'source' AND
            (s.org,s.actor,s.action,s.object,s.created) IS DISTINCT FROM
            (e.org,e.actor,e.action,e.object,e.created)
        ON CONFLICT DO NOTHING;
\endif
SELECT EXISTS(SELECT FROM public.discrepancies WHERE source=:'source') AS incident \gset
COMMIT;
\if :incident
    \echo 'Audit history mismatch. Inspect archive.public.discrepancies.'
    \quit
\endif
\echo OK
