-- The browser talks to Supabase only for auth; every table, view and function read goes through
-- the server with the service role (the server reads player rows with an explicit owner filter).
-- The client roles still held SELECT on several tables and could send arbitrary PostgREST filters,
-- including expensive regular expressions, which kept shared database connections busy until the
-- statement timeout. This closes the data API to the client roles:
--   1. no SELECT on any table, view or sequence in public, now or for tables created later;
--   2. a PostgREST pre-request function rejects every request made as anon or authenticated before
--      the request's own query is planned, so a filter never reaches the database.
-- Row Level Security and its policies stay as a second line of defence.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE SELECT ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE SELECT ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

CREATE FUNCTION public.reject_client_data_api() RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'the data API is available to the server only' USING ERRCODE = '42501';
  END IF;
END
$$;

COMMENT ON FUNCTION public.reject_client_data_api() IS
  'PostgREST pre-request check: rejects requests made with a client role before their query runs.';

-- PostgREST calls the pre-request function after switching to the request's role, so the client
-- roles need EXECUTE; calling it through /rpc only raises the same error.
REVOKE ALL ON FUNCTION public.reject_client_data_api() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reject_client_data_api() TO anon, authenticated, service_role;

ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.reject_client_data_api';
NOTIFY pgrst, 'reload config';
