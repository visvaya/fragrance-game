-- pgTAP: deleting an account keeps its games in the puzzles' statistics only as counts per puzzle,
-- outcome and number of attempts, with nothing that names the player, the session or a time.
BEGIN;
SET LOCAL ROLE postgres;
SET LOCAL search_path = public, extensions;
SELECT plan(11);

SELECT has_table('public', 'anonymous_result_counts', 'anonymous_result_counts exists');
SELECT columns_are('public', 'anonymous_result_counts',
  ARRAY['challenge_id', 'status', 'attempts', 'scoring_version', 'is_ranked', 'games'],
  'the counts keep no player, session, time or score');

SELECT col_not_null('public', 'game_results', 'status', 'every result has an outcome to be counted under');

SELECT ok((SELECT prosecdef FROM pg_proc WHERE oid = 'public.count_deleted_player_results()'::regprocedure),
  'count_deleted_player_results is SECURITY DEFINER');
SELECT ok((SELECT 'search_path=""' = ANY (proconfig) FROM pg_proc
  WHERE oid = 'public.count_deleted_player_results()'::regprocedure),
  'count_deleted_player_results pins an empty search_path');
SELECT ok(NOT has_function_privilege('anon', 'public.count_deleted_player_results()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.count_deleted_player_results()', 'EXECUTE'),
  'client roles cannot call count_deleted_player_results');

-- Two players who won the same puzzle in three attempts. The trigger on auth.users creates the
-- players rows.
INSERT INTO auth.users (id, is_anonymous, aud, role, created_at, updated_at) VALUES
  ('a0000000-0000-4000-8000-000000000031', false, 'authenticated', 'authenticated', now(), now()),
  ('a0000000-0000-4000-8000-000000000032', true, 'authenticated', 'authenticated', now(), now());
CREATE TEMP TABLE sample_puzzle AS
  SELECT dc.id FROM public.daily_challenges dc ORDER BY dc.challenge_date LIMIT 1;
INSERT INTO public.game_results (player_id, challenge_id, status, score, score_raw, attempts,
  time_seconds, completed_at, scoring_version, is_ranked)
SELECT p.id, s.id, 'won', 490, 490, 3, 75, '2026-12-08 23:30:00+00', 1, true
FROM sample_puzzle s
CROSS JOIN (VALUES ('a0000000-0000-4000-8000-000000000031'::uuid),
  ('a0000000-0000-4000-8000-000000000032'::uuid)) AS p(id);
SELECT is((SELECT count(*) FROM public.game_results WHERE player_id IN
    ('a0000000-0000-4000-8000-000000000031', 'a0000000-0000-4000-8000-000000000032')),
  2::bigint, 'the sample results exist');

CREATE TEMP VIEW sample_count AS
  SELECT coalesce((SELECT c.games FROM public.anonymous_result_counts c, sample_puzzle s
    WHERE c.challenge_id = s.id AND c.status = 'won' AND c.attempts = 3 AND c.scoring_version = 1
      AND c.is_ranked), 0) AS games;
CREATE TEMP TABLE count_before AS SELECT games FROM sample_count;

-- A count written earlier, in its own subtransaction, so it carries another transaction id.
SAVEPOINT earlier_count;
INSERT INTO public.anonymous_result_counts (challenge_id, status, attempts, scoring_version, is_ranked, games)
SELECT s.id, 'lost', 6, 1, true, 1 FROM sample_puzzle s ON CONFLICT DO NOTHING;
RELEASE SAVEPOINT earlier_count;

DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000031';
SELECT is((SELECT games FROM sample_count) - (SELECT games FROM count_before), 1::bigint,
  'a deleted player''s game is counted');

SAVEPOINT second_deletion;
DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000032';
RELEASE SAVEPOINT second_deletion;
SELECT is((SELECT games FROM sample_count) - (SELECT games FROM count_before), 2::bigint,
  'a second deleted player''s game adds to the same count');

SELECT is((SELECT count(DISTINCT xmin::text) FROM public.anonymous_result_counts), 1::bigint,
  'after a deletion every count row was last written by that deletion''s transaction');

SELECT is((SELECT count(*) FROM public.game_results WHERE player_id IN
    ('a0000000-0000-4000-8000-000000000031', 'a0000000-0000-4000-8000-000000000032')),
  0::bigint, 'the deleted players'' results are gone from game_results');

SELECT * FROM finish();
ROLLBACK;
