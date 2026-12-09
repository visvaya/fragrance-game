-- pgTAP: every table in public has Row Level Security and every view runs with the caller's rights,
-- found from the catalogue rather than a list of names, so a table or view added later is covered
-- without editing this file. No policy is required: client roles read and write nothing here
-- (07_client_table_privileges, 27_client_data_api_closed), so a table without policies denies all.
-- The checks first run against a probe table and view, so a check that finds nothing has been shown
-- to find something.
BEGIN;
-- The CI login role does not inherit postgres and cannot use the extensions schema, where
-- supabase test db installs pgTAP for the run; switch to postgres for this transaction.
SET LOCAL ROLE postgres;
SET LOCAL search_path = public, extensions;
SELECT plan(4);

CREATE TEMP VIEW tables_without_rls AS
  SELECT c.relname::text AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity;

CREATE TEMP VIEW views_with_owner_rights AS
  SELECT c.relname::text AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'v'
    AND NOT coalesce('security_invoker=true' = ANY (c.reloptions), false);

SAVEPOINT before_probes;
CREATE TABLE public.rls_probe (id int);
CREATE VIEW public.rls_probe_view AS SELECT 1 AS id;

SELECT is(
  (SELECT array_agg(name) FROM tables_without_rls),
  ARRAY['rls_probe'],
  'the check finds a public table created without Row Level Security'
);

SELECT is(
  (SELECT array_agg(name) FROM views_with_owner_rights),
  ARRAY['rls_probe_view'],
  'the check finds a public view that runs with its owner''s rights'
);

ROLLBACK TO SAVEPOINT before_probes;

SELECT is(
  (SELECT array_agg(name) FROM tables_without_rls),
  NULL::text[],
  'every public table has Row Level Security enabled'
);

SELECT is(
  (SELECT array_agg(name) FROM views_with_owner_rights),
  NULL::text[],
  'every public view runs with the rights of the caller (security_invoker)'
);

SELECT * FROM finish();
ROLLBACK;
