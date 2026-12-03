-- The client roles (anon, authenticated) hold no SELECT on these tables, so their read policies
-- never apply; the server reads with the service role, which bypasses Row Level Security.
-- Dropping them leaves no policy for the client roles in public. Every table keeps RLS enabled,
-- so a client role that gained a grant by mistake would still read no rows.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP POLICY IF EXISTS "Public read brands" ON public.brands;
DROP POLICY IF EXISTS "Public read concentrations" ON public.concentrations;
DROP POLICY IF EXISTS "Public read manufacturers" ON public.manufacturers;
DROP POLICY IF EXISTS "Owner read results" ON public.game_results;
DROP POLICY IF EXISTS "Owner read sessions" ON public.game_sessions;
DROP POLICY IF EXISTS "Owner read auth links" ON public.player_auth_links;
DROP POLICY IF EXISTS "Owner read streaks" ON public.player_streaks;
DROP POLICY IF EXISTS "Users can view own sessions" ON public.user_sessions;
