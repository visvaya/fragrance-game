-- Choose the perfume of a new daily challenge among those that rested longest.
--
-- pick_daily_perfume draws at random outside a fixed window (30 days, then 7), so a perfume may
-- return soon after the window ends while another waits much longer, and no draw is possible once
-- every perfume is inside the window. choose_daily_perfume picks at random among the third of the
-- pool that rested longest (at least three perfumes) instead: the next puzzle cannot be predicted
-- from the list of past ones, and repeats stay spread out.
--
-- eligible_puzzle_perfumes keeps the eligibility rules in one place: the first image present, not
-- uncertain, active, with a difficulty score (the game cannot load a puzzle without it) and with
-- top notes (linear perfumes keep their flat list there). last_used is the latest date of a
-- challenge with the perfume, future dates included, or null.
--
-- pick_daily_perfume stays until the code that calls it is no longer deployed.
--
-- Only the cron uses the view and the function, with the service role; client roles get nothing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE VIEW public.eligible_puzzle_perfumes WITH (security_invoker = true) AS
SELECT p.id AS perfume_id,
  p.brand_id,
  p.xsolve_score,
  (
    SELECT max(dc.challenge_date) FROM public.daily_challenges AS dc WHERE dc.perfume_id = p.id
  ) AS last_used
FROM public.perfume_assets AS pa
JOIN public.perfumes AS p ON p.id = pa.perfume_id
WHERE pa.image_key_step_1 IS NOT NULL
  AND p.is_uncertain = false
  AND p.is_active = true
  AND p.xsolve_score IS NOT NULL
  AND p.top_notes <> '{}';

REVOKE ALL ON public.eligible_puzzle_perfumes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.eligible_puzzle_perfumes TO service_role;

-- brand_gap_days: the same brand should not return less than this many days before or after
-- another of its puzzles; ignored when no perfume satisfies it.
-- unused_for_a_year: how many eligible perfumes were not used in the 365 days before puzzle_date.
-- Returns no row when no perfume is eligible.
CREATE FUNCTION public.choose_daily_perfume(puzzle_date date, brand_gap_days integer DEFAULT 7)
 RETURNS TABLE(perfume_id uuid, xsolve_score double precision, unused_for_a_year bigint)
 LANGUAGE sql
 VOLATILE SECURITY INVOKER
 SET search_path TO ''
AS $function$
  WITH candidates AS (
    -- A perfume of an adjacent day ranks last and one of a brand used too close before it, so each
    -- stays only when nothing better is left, and a lone perfume is still returned.
    SELECT e.perfume_id, e.xsolve_score, e.last_used,
      rank() OVER (
        ORDER BY EXISTS (
          SELECT 1
          FROM public.daily_challenges AS dc
          WHERE dc.perfume_id = e.perfume_id
            AND dc.challenge_date BETWEEN puzzle_date - 1 AND puzzle_date + 1
        ), EXISTS (
          SELECT 1
          FROM public.daily_challenges AS dc
          JOIN public.perfumes AS used ON used.id = dc.perfume_id
          WHERE used.brand_id = e.brand_id
            AND dc.challenge_date
              BETWEEN puzzle_date - (brand_gap_days - 1) AND puzzle_date + (brand_gap_days - 1)
        )
      ) AS spacing_place
    FROM public.eligible_puzzle_perfumes AS e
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
    (
      SELECT count(*)
      FROM public.eligible_puzzle_perfumes AS e
      WHERE e.last_used IS NULL OR e.last_used < puzzle_date - 365
    )
  FROM closest AS c
  ORDER BY random()
  LIMIT 1;
$function$;

REVOKE EXECUTE ON FUNCTION public.choose_daily_perfume(date, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.choose_daily_perfume(date, integer) TO service_role;
