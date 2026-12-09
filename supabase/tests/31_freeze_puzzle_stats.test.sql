-- pgTAP: a closed puzzle's statistics are frozen once, from the games finished by its grace
-- deadline, and a later account deletion leaves them unchanged.
BEGIN;
SET LOCAL ROLE postgres;
SET LOCAL search_path = public, extensions;
SELECT plan(12);

SELECT col_not_null('public', 'game_results', 'status', 'every result has an outcome to be counted under');
SELECT columns_are('public', 'puzzle_result_counts', ARRAY['challenge_id', 'status', 'attempts', 'games'],
  'the counts keep no player, session, time or score');
SELECT ok((SELECT prosecdef FROM pg_proc WHERE oid = 'public.freeze_closed_puzzle_stats()'::regprocedure),
  'freeze_closed_puzzle_stats is SECURITY DEFINER');
SELECT ok((SELECT 'search_path=""' = ANY (proconfig) FROM pg_proc
  WHERE oid = 'public.freeze_closed_puzzle_stats()'::regprocedure),
  'freeze_closed_puzzle_stats pins an empty search_path');
SELECT ok(NOT has_function_privilege('anon', 'public.freeze_closed_puzzle_stats()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.freeze_closed_puzzle_stats()', 'EXECUTE'),
  'client roles cannot freeze statistics');
SELECT ok(has_function_privilege('service_role', 'public.freeze_closed_puzzle_stats()', 'EXECUTE'),
  'service_role can freeze statistics');

-- A closed puzzle and four players: two won in three attempts and one lost by the deadline, one
-- finished after it. The trigger on auth.users creates the players rows.
INSERT INTO public.daily_challenges (id, challenge_date, perfume_id, seed_hash, snapshot_metadata,
  grace_deadline_at_utc)
SELECT 'c0000000-0000-4000-8000-000000000031', '2001-01-01', p.id, 'test-31', '{}'::jsonb,
  '2001-01-02 12:00:00+00'
FROM public.perfumes p ORDER BY p.id LIMIT 1;
INSERT INTO auth.users (id, is_anonymous, aud, role, created_at, updated_at)
SELECT ('a0000000-0000-4000-8000-00000000003' || n)::uuid, true, 'authenticated', 'authenticated', now(), now()
FROM generate_series(1, 4) AS n;
INSERT INTO public.game_results (player_id, challenge_id, status, score, score_raw, attempts, time_seconds,
  completed_at, scoring_version, is_ranked)
VALUES
  ('a0000000-0000-4000-8000-000000000031', 'c0000000-0000-4000-8000-000000000031', 'won', 490, 490, 3, 60,
    '2001-01-01 10:00:00+00', 1, false),
  ('a0000000-0000-4000-8000-000000000032', 'c0000000-0000-4000-8000-000000000031', 'won', 490, 490, 3, 70,
    '2001-01-01 11:00:00+00', 1, false),
  ('a0000000-0000-4000-8000-000000000033', 'c0000000-0000-4000-8000-000000000031', 'lost', 0, 0, 6, 80,
    '2001-01-01 12:00:00+00', 1, false),
  ('a0000000-0000-4000-8000-000000000034', 'c0000000-0000-4000-8000-000000000031', 'won', 700, 700, 2, 90,
    '2001-01-03 12:00:00+00', 1, false);
SELECT is((SELECT count(*) FROM public.game_results
  WHERE challenge_id = 'c0000000-0000-4000-8000-000000000031'), 4::bigint, 'the sample results exist');

CREATE TEMP VIEW sample_counts AS
  SELECT status, attempts, games FROM public.puzzle_result_counts
  WHERE challenge_id = 'c0000000-0000-4000-8000-000000000031';

SELECT ok(public.freeze_closed_puzzle_stats() >= 1, 'the closed puzzle is frozen');
SELECT set_eq('SELECT status, attempts, games FROM sample_counts',
  $$VALUES ('won'::text, 3, 2::bigint), ('lost'::text, 6, 1::bigint)$$,
  'the counts hold the games finished by the deadline');
SELECT is((SELECT games FROM public.frozen_puzzles WHERE challenge_id = 'c0000000-0000-4000-8000-000000000031'),
  3::bigint, 'the marker records how many games were counted');

DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000031';
SELECT public.freeze_closed_puzzle_stats();
SELECT set_eq('SELECT status, attempts, games FROM sample_counts',
  $$VALUES ('won'::text, 3, 2::bigint), ('lost'::text, 6, 1::bigint)$$,
  'a later account deletion and another run leave the counts unchanged');
SELECT is((SELECT count(*) FROM public.game_results WHERE player_id = 'a0000000-0000-4000-8000-000000000031'),
  0::bigint, 'the deleted player''s results are gone');

SELECT * FROM finish();
ROLLBACK;
