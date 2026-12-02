-- pgTAP: the data API serves only the server. Client roles read no table, view or sequence in
-- public, new tables do not become readable to them, and PostgREST rejects their requests in a
-- pre-request check before the request's own query runs.
BEGIN;
-- The CI login role does not inherit postgres and cannot use the extensions schema, where
-- supabase test db installs pgTAP for the run; switch to postgres for this transaction.
SET LOCAL ROLE postgres;
SET LOCAL search_path = public, extensions;
SELECT plan(7);

SELECT is(
  (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(role_name)
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
     AND has_any_column_privilege(r.role_name, c.oid, 'SELECT')),
  0,
  'client roles cannot select from any public table or view'
);

SELECT is(
  (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(role_name)
   WHERE n.nspname = 'public' AND c.relkind = 'S'
     AND has_sequence_privilege(r.role_name, c.oid, 'SELECT')),
  0,
  'client roles cannot read any public sequence'
);

SELECT is(
  (SELECT count(*)::int FROM pg_default_acl d, aclexplode(d.defaclacl) a
   WHERE (d.defaclnamespace = 0 OR d.defaclnamespace = 'public'::regnamespace)
     AND d.defaclrole = 'postgres'::regrole
     AND a.grantee IN ('anon'::regrole, 'authenticated'::regrole)
     AND d.defaclobjtype IN ('r', 'S')),
  0,
  'new tables and sequences created by postgres grant client roles nothing'
);

SELECT ok(
  EXISTS (
    SELECT 1 FROM pg_db_role_setting s, unnest(s.setconfig) AS c(setting)
    WHERE s.setrole = 'authenticator'::regrole AND s.setdatabase IN (0, (SELECT oid FROM pg_database WHERE datname = current_database()))
      AND c.setting = 'pgrst.db_pre_request=public.reject_client_data_api'),
  'PostgREST runs the client-role check before every request'
);

SELECT throws_ok(
  $$ SET LOCAL ROLE anon; SELECT public.reject_client_data_api() $$,
  '42501',
  'the data API is available to the server only',
  'the check rejects anon'
);

SELECT throws_ok(
  $$ SET LOCAL ROLE authenticated; SELECT public.reject_client_data_api() $$,
  '42501',
  'the data API is available to the server only',
  'the check rejects authenticated'
);

SELECT lives_ok(
  -- SET ROLE is checked against the login role, so the test can switch back to postgres.
  $$ SET LOCAL ROLE service_role; SELECT public.reject_client_data_api(); SET LOCAL ROLE postgres $$,
  'the check lets the server role through'
);

SELECT * FROM finish();
ROLLBACK;
