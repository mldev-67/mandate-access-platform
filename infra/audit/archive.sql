-- Independent PostgreSQL cluster. No portal accounts or foreign connections.
\getenv writer AUDIT_WRITER_PASS
CREATE ROLE audit_writer LOGIN PASSWORD :'writer';
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE TABLE public.events (
    source text NOT NULL, id bigint NOT NULL, org text, actor text, action text, object text,
    created timestamptz, archived_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (source,id)
);
CREATE TABLE public.discrepancies (
    source text NOT NULL, id bigint NOT NULL, kind text NOT NULL,
    detected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (source,id,kind)
);
GRANT SELECT, INSERT(source,id,org,actor,action,object,created) ON public.events TO audit_writer;
GRANT SELECT, INSERT(source,id,kind) ON public.discrepancies TO audit_writer;
