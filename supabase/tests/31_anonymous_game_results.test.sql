-- pgTAP: deleting an account keeps its game results for the puzzles' statistics, in
-- anonymous_game_results, without the player, the session or the time of day.
BEGIN;
SET LOCAL ROLE postgres;
SET LOCAL search_path = public, extensions;
SELECT plan(11);

SELECT has_table('public', 'anonymous_game_results', 'anonymous_game_results exists');
SELECT hasnt_column('public', 'anonymous_game_results', 'player_id', 'anonymous results name no player');
SELECT hasnt_column('public', 'anonymous_game_results', 'session_id', 'anonymous results name no session');
SELECT hasnt_column('public', 'anonymous_game_results', 'completed_at', 'anonymous results keep no time of day');

SELECT ok((SELECT prosecdef FROM pg_proc WHERE oid = 'public.anonymize_player_results()'::regprocedure),
  'anonymize_player_results is SECURITY DEFINER');
SELECT ok((SELECT 'search_path=""' = ANY (proconfig) FROM pg_proc
  WHERE oid = 'public.anonymize_player_results()'::regprocedure),
  'anonymize_player_results pins an empty search_path');
SELECT ok(NOT has_function_privilege('anon', 'public.anonymize_player_results()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.anonymize_player_results()', 'EXECUTE'),
  'client roles cannot call anonymize_player_results');

-- A player with one finished game. The trigger on auth.users creates the players row.
INSERT INTO auth.users (id, is_anonymous, aud, role, created_at, updated_at) VALUES
  ('a0000000-0000-4000-8000-000000000031', false, 'authenticated', 'authenticated', now(), now());
INSERT INTO public.game_sessions (id, player_id, challenge_id, attempts_count, last_nonce, status, guesses)
SELECT 'b0000000-0000-4000-8000-000000000031', 'a0000000-0000-4000-8000-000000000031', dc.id, 3, 'n1',
  'won', '[]'::jsonb
FROM public.daily_challenges dc ORDER BY dc.challenge_date LIMIT 1;
INSERT INTO public.game_results (player_id, session_id, challenge_id, status, score, score_raw, attempts,
  time_seconds, completed_at, scoring_version, is_ranked)
SELECT s.player_id, s.id, s.challenge_id, 'won', 490, 490, 3, 75, '2026-12-08 23:30:00+00', 1, true
FROM public.game_sessions s WHERE s.id = 'b0000000-0000-4000-8000-000000000031';
SELECT is((SELECT count(*) FROM public.game_results WHERE player_id = 'a0000000-0000-4000-8000-000000000031'),
  1::bigint, 'the sample result exists');

CREATE TEMP TABLE before_delete AS SELECT id FROM public.anonymous_game_results;

DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000031';

SELECT is((SELECT count(*) FROM public.game_results WHERE player_id = 'a0000000-0000-4000-8000-000000000031'),
  0::bigint, 'the deleted player''s results are gone from game_results');
SELECT is((SELECT count(*) FROM public.anonymous_game_results WHERE id NOT IN (SELECT id FROM before_delete)),
  1::bigint, 'one anonymous result was added');
SELECT results_eq(
  $$SELECT a.status, a.score, a.attempts, a.time_seconds, a.completed_on, a.is_ranked,
      a.challenge_id = (SELECT dc.id FROM public.daily_challenges dc ORDER BY dc.challenge_date LIMIT 1)
    FROM public.anonymous_game_results a WHERE a.id NOT IN (SELECT id FROM before_delete)$$,
  $$VALUES ('won'::text, 490, 3, 75, '2026-12-08'::date, true, true)$$,
  'the anonymous result keeps the puzzle, the outcome and the day'
);

SELECT * FROM finish();
ROLLBACK;
