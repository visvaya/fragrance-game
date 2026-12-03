-- pgTAP: finish_game_session writes the final move and the result together, only for the
-- player's own active session, and a later guest transfer moves both rows.
BEGIN;
SET LOCAL ROLE postgres;
SET LOCAL search_path = public, extensions;
SELECT plan(17);

SELECT has_function('public', 'finish_game_session',
  ARRAY['uuid', 'uuid', 'text', 'text', 'jsonb', 'timestamp with time zone', 'jsonb']);
SELECT ok((SELECT prosecdef FROM pg_proc
  WHERE oid = 'public.finish_game_session(uuid, uuid, text, text, jsonb, timestamptz, jsonb)'::regprocedure),
  'finish_game_session is SECURITY DEFINER');
SELECT ok((SELECT 'search_path=""' = ANY (proconfig) FROM pg_proc
  WHERE oid = 'public.finish_game_session(uuid, uuid, text, text, jsonb, timestamptz, jsonb)'::regprocedure),
  'finish_game_session pins an empty search_path');
SELECT ok(NOT has_function_privilege('anon',
  'public.finish_game_session(uuid, uuid, text, text, jsonb, timestamptz, jsonb)', 'EXECUTE'),
  'anon cannot finish a game');
SELECT ok(NOT has_function_privilege('authenticated',
  'public.finish_game_session(uuid, uuid, text, text, jsonb, timestamptz, jsonb)', 'EXECUTE'),
  'authenticated cannot finish a game');
SELECT ok(has_function_privilege('service_role',
  'public.finish_game_session(uuid, uuid, text, text, jsonb, timestamptz, jsonb)', 'EXECUTE'),
  'service_role can finish a game');

-- A guest with an active game on its last attempt, and a registered account. The trigger on
-- auth.users creates their players rows.
INSERT INTO auth.users (id, is_anonymous, aud, role, created_at, updated_at) VALUES
  ('a0000000-0000-4000-8000-000000000001', true, 'authenticated', 'authenticated', now(), now()),
  ('a0000000-0000-4000-8000-000000000002', false, 'authenticated', 'authenticated', now(), now());
INSERT INTO public.game_sessions (id, player_id, challenge_id, attempts_count, last_nonce, status, guesses)
SELECT 'b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', dc.id, 5, 'n1',
  'active', '[]'::jsonb
FROM public.daily_challenges dc ORDER BY dc.challenge_date LIMIT 1;
SELECT is((SELECT count(*) FROM public.game_sessions WHERE id = 'b0000000-0000-4000-8000-000000000001'),
  1::bigint, 'the sample session exists');

CREATE FUNCTION pg_temp.finish(p_player uuid, p_expected text) RETURNS SETOF text LANGUAGE sql AS $$
  SELECT f.status || ' ' || f.last_nonce || ' ' || f.attempts_count
  FROM public.finish_game_session(p_player, 'b0000000-0000-4000-8000-000000000001', p_expected, 'n2',
    '[{"isSkip": true}]'::jsonb, '2026-12-03 12:00:00+00',
    '{"attempts": 6, "score": 0, "score_raw": 0, "scoring_version": 1, "status": "lost",
      "time_seconds": 42, "is_ranked": true}'::jsonb) AS f;
$$;

SELECT is_empty($$ SELECT * FROM pg_temp.finish('a0000000-0000-4000-8000-000000000002', 'n1') $$,
  'another player cannot finish the session');
SELECT is((SELECT s.status || ' ' || s.last_nonce || ' ' || (SELECT count(*) FROM public.game_results r
    WHERE r.session_id = s.id) FROM public.game_sessions s WHERE s.id = 'b0000000-0000-4000-8000-000000000001'),
  'active n1 0', 'a refused call writes nothing');

SELECT is_empty($$ SELECT * FROM pg_temp.finish('a0000000-0000-4000-8000-000000000001', 'stale') $$,
  'a stale nonce finishes nothing');

SELECT results_eq($$ SELECT * FROM pg_temp.finish('a0000000-0000-4000-8000-000000000001', 'n1') $$,
  $$ VALUES ('lost n2 6') $$, 'the owner finishes the session');
SELECT is((SELECT s.status || ' ' || s.attempts_count || ' ' || s.last_guess::text || ' ' || s.guesses::text
    FROM public.game_sessions s WHERE s.id = 'b0000000-0000-4000-8000-000000000001'),
  'lost 6 2026-12-03 12:00:00+00 [{"isSkip": true}]', 'the session holds the final move');
SELECT is((SELECT r.player_id::text || ' ' || r.status || ' ' || r.attempts || ' ' || r.time_seconds || ' '
    || r.is_ranked || ' ' || (r.challenge_id = s.challenge_id)
    FROM public.game_results r JOIN public.game_sessions s ON s.id = r.session_id
    WHERE r.session_id = 'b0000000-0000-4000-8000-000000000001'),
  'a0000000-0000-4000-8000-000000000001 lost 6 42 true true', 'the result is written with the move');

SELECT is_empty($$ SELECT * FROM pg_temp.finish('a0000000-0000-4000-8000-000000000001', 'n2') $$,
  'a finished session cannot be finished again');
SELECT is((SELECT count(*) FROM public.game_results WHERE session_id = 'b0000000-0000-4000-8000-000000000001'),
  1::bigint, 'the session keeps one result');

SELECT lives_ok($$ SELECT public.transfer_guest_games('a0000000-0000-4000-8000-000000000001',
  'a0000000-0000-4000-8000-000000000002', 'merge') $$, 'the guest games move to the account');
SELECT is((SELECT s.player_id::text || ' ' || r.player_id::text || ' ' || r.is_ranked
    FROM public.game_sessions s JOIN public.game_results r ON r.session_id = s.id
    WHERE s.id = 'b0000000-0000-4000-8000-000000000001'),
  'a0000000-0000-4000-8000-000000000002 a0000000-0000-4000-8000-000000000002 false',
  'the session and its result move together');

SELECT * FROM finish();
ROLLBACK;
