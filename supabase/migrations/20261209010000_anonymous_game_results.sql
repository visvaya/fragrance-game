-- Deleting a player removed their game results with them (ON DELETE CASCADE from players), so a
-- deleted account also left the puzzles' statistics. Before a players row goes, its results are
-- copied to anonymous_game_results without the player, the session or the time of day: the day
-- alone, because an exact finish time could be matched against analytics events to find the
-- person again. game_results.player_id stays NOT NULL, so "one game per player and day" still
-- holds for every row there.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- squawk-ignore-file prefer-bigint-over-int
-- The integer columns copy game_results' own types; their values stay small (score at most 1300,
-- attempts at most 6, time_seconds one game's length).
CREATE TABLE public.anonymous_game_results (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  challenge_id uuid NOT NULL,
  status text,
  score integer NOT NULL,
  score_raw integer NOT NULL,
  attempts integer NOT NULL,
  time_seconds integer NOT NULL,
  completed_on date,
  scoring_version integer NOT NULL,
  is_ranked boolean NOT NULL,
  CONSTRAINT anonymous_game_results_pkey PRIMARY KEY (id),
  CONSTRAINT anonymous_game_results_attempts_check CHECK (attempts >= 1 AND attempts <= 6),
  CONSTRAINT anonymous_game_results_status_check CHECK (status = ANY (ARRAY['won', 'lost', 'abandoned'])),
  CONSTRAINT anonymous_game_results_challenge_id_fkey
    FOREIGN KEY (challenge_id) REFERENCES public.daily_challenges(id)
);

CREATE INDEX idx_anonymous_game_results_challenge_id ON public.anonymous_game_results USING btree (challenge_id);

ALTER TABLE public.anonymous_game_results ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.anonymous_game_results FROM anon, authenticated;

CREATE FUNCTION public.anonymize_player_results()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.anonymous_game_results
    (challenge_id, status, score, score_raw, attempts, time_seconds, completed_on, scoring_version, is_ranked)
  SELECT r.challenge_id, r.status, r.score, r.score_raw, r.attempts, r.time_seconds,
    (r.completed_at AT TIME ZONE 'UTC')::date, r.scoring_version, r.is_ranked
  FROM public.game_results r
  WHERE r.player_id = OLD.id;
  RETURN OLD;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.anonymize_player_results() FROM PUBLIC, anon, authenticated;

-- BEFORE: the cascade that deletes the results runs after the players row is gone.
CREATE TRIGGER anonymize_results_before_player_delete
  BEFORE DELETE ON public.players
  FOR EACH ROW EXECUTE FUNCTION public.anonymize_player_results();
