-- Deleting a player removed their game results with them (ON DELETE CASCADE from players), so a
-- deleted account also left the puzzles' statistics. Before a players row goes, its results are
-- added to anonymous_result_counts: per puzzle, outcome and number of attempts, a count of games
-- and nothing else. Copied rows could be tied back to the person: the exact game time and one
-- player's run of games over many days match the analytics events sent under the player's id.
-- A count holds neither. game_results.player_id stays NOT NULL, so "one game per player and day"
-- still holds for every row there.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- squawk-ignore-file prefer-bigint-over-int
-- attempts and scoring_version copy game_results' own types and stay small (attempts 1 to 6);
-- the count itself is bigint.
CREATE TABLE public.anonymous_result_counts (
  challenge_id uuid NOT NULL,
  status text NOT NULL,
  attempts integer NOT NULL,
  scoring_version integer NOT NULL,
  is_ranked boolean NOT NULL,
  games bigint NOT NULL,
  CONSTRAINT anonymous_result_counts_pkey
    PRIMARY KEY (challenge_id, status, attempts, scoring_version, is_ranked),
  CONSTRAINT anonymous_result_counts_attempts_check CHECK (attempts >= 1 AND attempts <= 6),
  CONSTRAINT anonymous_result_counts_games_check CHECK (games >= 1),
  CONSTRAINT anonymous_result_counts_status_check CHECK (status = ANY (ARRAY['won', 'lost', 'abandoned'])),
  CONSTRAINT anonymous_result_counts_challenge_id_fkey
    FOREIGN KEY (challenge_id) REFERENCES public.daily_challenges(id)
);

ALTER TABLE public.anonymous_result_counts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.anonymous_result_counts FROM anon, authenticated;

CREATE FUNCTION public.count_deleted_player_results()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.anonymous_result_counts AS c
    (challenge_id, status, attempts, scoring_version, is_ranked, games)
  SELECT r.challenge_id, r.status, r.attempts, r.scoring_version, r.is_ranked, count(*)
  FROM public.game_results r
  WHERE r.player_id = OLD.id AND r.status IS NOT NULL
  GROUP BY r.challenge_id, r.status, r.attempts, r.scoring_version, r.is_ranked
  ON CONFLICT (challenge_id, status, attempts, scoring_version, is_ranked)
    DO UPDATE SET games = c.games + EXCLUDED.games;
  RETURN OLD;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.count_deleted_player_results() FROM PUBLIC, anon, authenticated;

-- BEFORE: the cascade that deletes the results runs after the players row is gone.
CREATE TRIGGER count_results_before_player_delete
  BEFORE DELETE ON public.players
  FOR EACH ROW EXECUTE FUNCTION public.count_deleted_player_results();
