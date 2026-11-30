-- Let a perfume without an illustration be a daily puzzle: its main accords take the picture's place.
--
-- perfumes.main_accords holds the accords from the strongest to the weakest. The import fills it only
-- for perfumes with a difficulty score. It is part of the answer, so no public view exposes it.
--
-- game_settings.accord_puzzles_enabled switches such puzzles on and off without a release. Off (the
-- default), the pool is the one before this migration. A puzzle already created keeps its perfume.
--
-- choose_daily_perfume prefers an illustrated perfume that was not used for a year while the pool
-- also holds perfumes without an illustration; otherwise a newly added illustration would wait
-- behind about 1400 unused perfumes. A pool of illustrated perfumes only is drawn from as before.
--
-- pick_daily_perfume goes: no deployed code calls it since choose_daily_perfume replaced it.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE public.perfumes ADD COLUMN main_accords text[];

COMMENT ON COLUMN public.perfumes.main_accords IS
  'Main accords from the strongest to the weakest; null when not imported.';

CREATE TABLE public.game_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  accord_puzzles_enabled boolean NOT NULL DEFAULT false
);

COMMENT ON TABLE public.game_settings IS 'One row of game switches, read by the server only.';

ALTER TABLE public.game_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.game_settings FROM PUBLIC, anon, authenticated;

INSERT INTO public.game_settings DEFAULT VALUES;

CREATE OR REPLACE VIEW public.eligible_puzzle_perfumes WITH (security_invoker = true) AS
SELECT p.id AS perfume_id,
  p.brand_id,
  p.xsolve_score,
  (
    SELECT max(dc.challenge_date) FROM public.daily_challenges AS dc WHERE dc.perfume_id = p.id
  ) AS last_used,
  pa.image_key_step_1 IS NOT NULL AS has_image
FROM public.perfumes AS p
LEFT JOIN public.perfume_assets AS pa ON pa.perfume_id = p.id
WHERE p.is_uncertain = false
  AND p.is_active = true
  AND p.xsolve_score IS NOT NULL
  AND p.top_notes <> '{}'
  AND (
    pa.image_key_step_1 IS NOT NULL
    -- Five accords, one uncovered by each attempt before the last.
    OR (
      cardinality(p.main_accords) = 5
      AND (SELECT s.accord_puzzles_enabled FROM public.game_settings AS s)
    )
  );

CREATE OR REPLACE FUNCTION public.choose_daily_perfume(puzzle_date date, brand_gap_days integer DEFAULT 7)
 RETURNS TABLE(perfume_id uuid, xsolve_score double precision, unused_for_a_year bigint)
 LANGUAGE sql
 VOLATILE SECURITY INVOKER
 SET search_path TO ''
AS $function$
  WITH pool AS (
    SELECT e.perfume_id, e.brand_id, e.xsolve_score, e.last_used, e.has_image,
      e.last_used IS NULL OR e.last_used < puzzle_date - 365 AS is_unused_for_a_year,
      bool_and(e.has_image) OVER () AS is_all_illustrated
    FROM public.eligible_puzzle_perfumes AS e
  ), candidates AS (
    -- A perfume of an adjacent day ranks last and one of a brand used too close before it, so each
    -- stays only when nothing better is left, and a lone perfume is still returned.
    SELECT c.perfume_id, c.xsolve_score, c.last_used,
      rank() OVER (
        ORDER BY EXISTS (
          SELECT 1
          FROM public.daily_challenges AS dc
          WHERE dc.perfume_id = c.perfume_id
            AND dc.challenge_date BETWEEN puzzle_date - 1 AND puzzle_date + 1
        ), EXISTS (
          SELECT 1
          FROM public.daily_challenges AS dc
          JOIN public.perfumes AS used ON used.id = dc.perfume_id
          WHERE used.brand_id = c.brand_id
            AND dc.challenge_date
              BETWEEN puzzle_date - (brand_gap_days - 1) AND puzzle_date + (brand_gap_days - 1)
        ), NOT (c.is_all_illustrated OR (c.has_image AND c.is_unused_for_a_year))
      ) AS spacing_place
    FROM pool AS c
  ), rested AS (
    SELECT c.perfume_id, c.xsolve_score,
      rank() OVER (ORDER BY c.last_used NULLS FIRST) AS place,
      count(*) OVER () AS total
    FROM candidates AS c
    WHERE c.spacing_place = 1
  ), graded AS (
    SELECT r.perfume_id, r.xsolve_score, percent_rank() OVER (ORDER BY r.xsolve_score) AS difficulty
    FROM rested AS r
    WHERE r.place <= GREATEST(3, ceil(r.total / 3.0))
  ), closest AS (
    -- The difficulty rises over the week: Monday aims at the easiest seventh, Sunday at the
    -- hardest. random() keeps equally close perfumes equally likely to be among the five.
    SELECT g.perfume_id, g.xsolve_score
    FROM graded AS g
    ORDER BY abs(g.difficulty - (extract(isodow FROM puzzle_date) - 0.5) / 7), random()
    LIMIT 5
  )
  SELECT c.perfume_id, c.xsolve_score,
    (SELECT count(*) FROM pool AS p WHERE p.is_unused_for_a_year)
  FROM closest AS c
  ORDER BY random()
  LIMIT 1;
$function$;

-- squawk-ignore ban-drop-function
DROP FUNCTION public.pick_daily_perfume(date);
