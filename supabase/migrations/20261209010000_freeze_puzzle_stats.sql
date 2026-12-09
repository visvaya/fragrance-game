-- Deleting a player removes their game results (ON DELETE CASCADE from players), so the puzzles'
-- statistics would change with every deleted account. Once a puzzle closes (its grace deadline has
-- passed), freeze_closed_puzzle_stats stores the distribution of its games, counted from all
-- players at once and never recomputed; a later deletion leaves it as it is. Nothing is written
-- when a player is deleted, because any write at that moment carries a trace of that one person
-- (the time of the change, the transaction id, the rows' order on disk). Games of an account
-- deleted before its puzzles froze are not counted. The nightly cron calls the function; this
-- migration freezes the puzzles already closed.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- A result without an outcome could not be counted; none exists (2026-12-09) and every write sets
-- one. The scan under the lock reads 83 rows (2026-12-09).
-- squawk-ignore adding-not-nullable-field
ALTER TABLE public.game_results ALTER COLUMN status SET NOT NULL;

-- One row per frozen puzzle: the marker that it is done, and how many games it counted (the
-- statistics view marks small samples).
CREATE TABLE public.frozen_puzzles (
  challenge_id uuid NOT NULL,
  games bigint NOT NULL,
  frozen_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT frozen_puzzles_pkey PRIMARY KEY (challenge_id),
  CONSTRAINT frozen_puzzles_games_check CHECK (games >= 0),
  CONSTRAINT frozen_puzzles_challenge_id_fkey
    FOREIGN KEY (challenge_id) REFERENCES public.daily_challenges(id)
);

-- squawk-ignore-file prefer-bigint-over-int
-- attempts copies game_results' own type and stays between 1 and 6; the count itself is bigint.
CREATE TABLE public.puzzle_result_counts (
  challenge_id uuid NOT NULL,
  status text NOT NULL,
  attempts integer NOT NULL,
  games bigint NOT NULL,
  CONSTRAINT puzzle_result_counts_pkey PRIMARY KEY (challenge_id, status, attempts),
  CONSTRAINT puzzle_result_counts_attempts_check CHECK (attempts >= 1 AND attempts <= 6),
  CONSTRAINT puzzle_result_counts_games_check CHECK (games >= 1),
  CONSTRAINT puzzle_result_counts_status_check CHECK (status = ANY (ARRAY['won', 'lost', 'abandoned'])),
  CONSTRAINT puzzle_result_counts_challenge_id_fkey
    FOREIGN KEY (challenge_id) REFERENCES public.frozen_puzzles(challenge_id)
);

ALTER TABLE public.frozen_puzzles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.puzzle_result_counts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.frozen_puzzles, public.puzzle_result_counts FROM anon, authenticated;

-- Freezes every closed puzzle not frozen yet, so a missed night is caught up, and a second run in
-- parallel or later adds nothing (the marker's primary key decides). Counts the games finished by
-- the grace deadline. Returns how many puzzles it froze.
CREATE FUNCTION public.freeze_closed_puzzle_stats()
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH frozen AS (
    INSERT INTO public.frozen_puzzles (challenge_id, games)
    SELECT dc.id,
      (SELECT count(*) FROM public.game_results r
        WHERE r.challenge_id = dc.id AND r.completed_at <= dc.grace_deadline_at_utc)
    FROM public.daily_challenges dc
    WHERE dc.grace_deadline_at_utc < now()
      AND NOT EXISTS (SELECT 1 FROM public.frozen_puzzles f WHERE f.challenge_id = dc.id)
    ON CONFLICT (challenge_id) DO NOTHING
    RETURNING challenge_id
  ),
  counted AS (
    -- Runs although the final SELECT does not read it: data-modifying CTEs always run.
    INSERT INTO public.puzzle_result_counts (challenge_id, status, attempts, games)
    SELECT r.challenge_id, r.status, r.attempts, count(*)
    FROM public.game_results r
    JOIN frozen f ON f.challenge_id = r.challenge_id
    JOIN public.daily_challenges dc ON dc.id = r.challenge_id
    WHERE r.completed_at <= dc.grace_deadline_at_utc
    GROUP BY r.challenge_id, r.status, r.attempts
    RETURNING 1
  )
  SELECT count(*)::integer FROM frozen;
$$;

REVOKE EXECUTE ON FUNCTION public.freeze_closed_puzzle_stats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.freeze_closed_puzzle_stats() TO service_role;

SELECT public.freeze_closed_puzzle_stats();
