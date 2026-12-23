\getenv source SOURCE_DB
BEGIN;
SET LOCAL search_path = pg_catalog;
CREATE TEMP TABLE snapshot (
    id bigint PRIMARY KEY, org text, actor text, action text, object text, created timestamptz
) ON COMMIT DROP;
\copy snapshot FROM '/tmp/events.bin' WITH (FORMAT binary)
INSERT INTO public.events(source,id,org,actor,action,object,created)
    SELECT :'source',s.* FROM snapshot s ON CONFLICT DO NOTHING;
-- Compare the full small lab dataset. A high-water ID alone would skip late commits.
INSERT INTO public.discrepancies(source,id,kind)
    SELECT e.source,e.id,CASE WHEN s.id IS NULL THEN 'missing' ELSE 'changed' END
      FROM public.events e LEFT JOIN snapshot s USING(id)
     WHERE e.source=:'source' AND (s.id IS NULL OR
        (s.org,s.actor,s.action,s.object,s.created) IS DISTINCT FROM
        (e.org,e.actor,e.action,e.object,e.created))
    ON CONFLICT DO NOTHING;
SELECT EXISTS(SELECT FROM public.discrepancies WHERE source=:'source') AS incident \gset
COMMIT;
\if :incident
    \echo 'Audit history mismatch. Inspect archive.public.discrepancies.'
    \quit
\endif
\echo OK
