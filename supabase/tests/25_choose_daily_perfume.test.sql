-- pgTAP: choose_daily_perfume picks among the eligible perfumes that rested longest, keeps a brand
-- apart, follows the weekday difficulty and is callable by the service role only.
-- Takes every existing perfume out of the pool, then inserts probe brands, perfumes and challenges
-- dated around 2001-01-01 (a Monday, long before the first real puzzle); all rolled back.
BEGIN;
-- The CI login role does not inherit postgres and cannot use the extensions schema, where
-- supabase test db installs pgTAP for the run; switch to postgres for this transaction.
SET LOCAL ROLE postgres;
SET LOCAL search_path = public, extensions;
SELECT plan(37);

-- Privileges -------------------------------------------------------------------------------------

SELECT has_function('public', 'choose_daily_perfume', ARRAY['date', 'integer'],
  'choose_daily_perfume(date, integer) exists');
SELECT ok(NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.choose_daily_perfume(date, integer)'::regprocedure),
  'choose_daily_perfume runs as the caller (SECURITY INVOKER)');
SELECT ok((SELECT reloptions @> ARRAY['security_invoker=true'] FROM pg_class WHERE oid = 'public.eligible_puzzle_perfumes'::regclass),
  'eligible_puzzle_perfumes runs as the caller (security_invoker)');
SELECT ok(NOT has_function_privilege('anon', 'public.choose_daily_perfume(date, integer)', 'EXECUTE'), 'anon cannot choose the daily perfume');
SELECT ok(NOT has_function_privilege('authenticated', 'public.choose_daily_perfume(date, integer)', 'EXECUTE'), 'authenticated cannot choose the daily perfume');
SELECT ok(has_function_privilege('service_role', 'public.choose_daily_perfume(date, integer)', 'EXECUTE'), 'service_role can choose the daily perfume');
SELECT ok(NOT has_any_column_privilege('anon', 'public.eligible_puzzle_perfumes', 'SELECT'), 'anon cannot read the puzzle pool');
SELECT ok(NOT has_any_column_privilege('authenticated', 'public.eligible_puzzle_perfumes', 'SELECT'), 'authenticated cannot read the puzzle pool');
SELECT ok(has_table_privilege('service_role', 'public.eligible_puzzle_perfumes', 'SELECT'), 'service_role can read the puzzle pool');

-- Empty pool -------------------------------------------------------------------------------------

UPDATE public.perfumes SET is_uncertain = true
WHERE id IN (SELECT perfume_id FROM public.eligible_puzzle_perfumes);
SELECT is_empty('SELECT * FROM public.eligible_puzzle_perfumes', 'the pool is empty without the existing perfumes');
SELECT is_empty($$SELECT * FROM public.choose_daily_perfume('2001-01-01')$$, 'an empty pool returns no row');

-- Probes -----------------------------------------------------------------------------------------

INSERT INTO public.brands (name, slug)
SELECT slug, slug FROM unnest(ARRAY['pgtap-choose-a', 'pgtap-choose-b', 'pgtap-choose-c', 'pgtap-choose-d']) AS slug;

CREATE FUNCTION pg_temp.add_probes(brand text, slugs text[], uncertain boolean, active boolean,
  scores double precision[], notes text[], with_assets boolean) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.perfumes (brand_id, name, source_record_slug, is_uncertain, is_active, xsolve_score, top_notes)
  SELECT b.id, probe.slug, probe.slug, uncertain, active, probe.score, notes
  FROM public.brands AS b, unnest(slugs, scores) AS probe(slug, score)
  WHERE b.slug = brand;
  INSERT INTO public.perfume_assets (perfume_id, asset_random_id, image_key_step_1, image_key_step_2,
    image_key_step_3, image_key_step_4, image_key_step_5, image_key_step_6)
  SELECT p.id, md5(p.source_record_slug),
    'a/' || md5(p.source_record_slug) || '/' || md5(p.source_record_slug || '1') || '.avif',
    'a/' || md5(p.source_record_slug) || '/' || md5(p.source_record_slug || '2') || '.avif',
    'a/' || md5(p.source_record_slug) || '/' || md5(p.source_record_slug || '3') || '.avif',
    'a/' || md5(p.source_record_slug) || '/' || md5(p.source_record_slug || '4') || '.avif',
    'a/' || md5(p.source_record_slug) || '/' || md5(p.source_record_slug || '5') || '.avif',
    'a/' || md5(p.source_record_slug) || '/' || md5(p.source_record_slug || '6') || '.avif'
  FROM public.perfumes AS p
  WHERE with_assets AND p.source_record_slug = ANY (slugs);
$$;
CREATE FUNCTION pg_temp.use_perfume(probe_slug text, day date) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.daily_challenges (challenge_date, challenge_number, perfume_id, seed_hash,
    snapshot_metadata, grace_deadline_at_utc)
  SELECT day, 0, p.id, 'pgtap-choose', '{}', day + time '23:59:59'
  FROM public.perfumes AS p WHERE p.source_record_slug = probe_slug;
$$;
-- The distinct perfumes of 200 draws, as the sorted ends of their slugs. The draw number in the
-- argument makes the planner call the function again for every draw. A perfume that is one of five
-- equally likely ones is missed with a probability below 1e-19.
CREATE FUNCTION pg_temp.drawn(day date, gap integer DEFAULT 7) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(pick.slug, ' ' ORDER BY pick.slug)
  FROM (
    SELECT DISTINCT replace(p.source_record_slug, 'pgtap-choose-', '') AS slug
    FROM generate_series(1, 200) AS draw
    CROSS JOIN LATERAL public.choose_daily_perfume(day + 0 * draw, gap) AS choice
    JOIN public.perfumes AS p ON p.id = choice.perfume_id
  ) AS pick;
$$;

-- Seven eligible probes, whose slugs sort by last use, and one probe per broken rule.
SELECT pg_temp.add_probes('pgtap-choose-a',
  (SELECT array_agg('pgtap-choose-' || n ORDER BY n) FROM generate_series(1, 7) AS n),
  false, true, '{0.1,0.2,0.3,0.4,0.5,0.6,0.7}', '{Bergamot}', true);
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-uncertain}', true, true, '{0.5}', '{Bergamot}', true);
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-inactive}', false, false, '{0.5}', '{Bergamot}', true);
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-no-score}', false, true, '{NULL}', '{Bergamot}', true);
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-empty-notes}', false, true, '{0.5}', '{}', true);
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-null-notes}', false, true, '{0.5}', NULL, true);
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-no-assets}', false, true, '{0.5}', '{Bergamot}', false);
-- 2000-01-02 is exactly 365 days before 2001-01-01.
SELECT pg_temp.use_perfume('pgtap-choose-2', '1999-06-01');
SELECT pg_temp.use_perfume('pgtap-choose-2', '2000-01-01');
SELECT pg_temp.use_perfume('pgtap-choose-3', '2000-01-02');
SELECT pg_temp.use_perfume('pgtap-choose-4', '2000-03-01');
SELECT pg_temp.use_perfume('pgtap-choose-5', '2000-04-01');
SELECT pg_temp.use_perfume('pgtap-choose-6', '2000-05-01');
SELECT pg_temp.use_perfume('pgtap-choose-7', '2000-06-01');

SELECT is(
  (SELECT count(*) FROM public.perfumes AS p
   LEFT JOIN public.perfume_assets AS pa ON pa.perfume_id = p.id
   WHERE p.source_record_slug LIKE 'pgtap-choose-%'
     AND (pa.perfume_id IS NOT NULL OR p.source_record_slug = 'pgtap-choose-no-assets')),
  13::bigint,
  'the thirteen probe perfumes exist, each with assets except the image-less one'
);
SELECT is((SELECT count(*) FROM public.daily_challenges WHERE seed_hash = 'pgtap-choose'), 7::bigint,
  'the seven probe challenges exist');
SELECT results_eq(
  $$SELECT p.source_record_slug, e.last_used, e.xsolve_score, e.brand_id = p.brand_id
    FROM public.eligible_puzzle_perfumes AS e JOIN public.perfumes AS p ON p.id = e.perfume_id
    ORDER BY p.source_record_slug$$,
  $$VALUES ('pgtap-choose-1', NULL::date, 0.1::double precision, true),
           ('pgtap-choose-2', '2000-01-01', 0.2, true),
           ('pgtap-choose-3', '2000-01-02', 0.3, true),
           ('pgtap-choose-4', '2000-03-01', 0.4, true),
           ('pgtap-choose-5', '2000-04-01', 0.5, true),
           ('pgtap-choose-6', '2000-05-01', 0.6, true),
           ('pgtap-choose-7', '2000-06-01', 0.7, true)$$,
  'the pool holds only the eligible perfumes, each with the date of its latest challenge'
);

-- Longest rest -----------------------------------------------------------------------------------

SELECT is(pg_temp.drawn('2001-01-01'), '1 2 3',
  'of seven perfumes the three that rested longest are drawn, a never-used one among them');
SELECT is((SELECT unused_for_a_year FROM public.choose_daily_perfume('2001-01-01')), 2::bigint,
  'counts the perfumes never used or used more than 365 days before');
SELECT is(
  (SELECT count(*) FROM generate_series(1, 50) AS draw
   CROSS JOIN LATERAL public.choose_daily_perfume('2001-01-01'::date + 0 * draw) AS choice
   JOIN public.perfumes AS p ON p.id = choice.perfume_id AND p.xsolve_score = choice.xsolve_score),
  50::bigint,
  'every draw returns the perfume''s own difficulty score'
);
SELECT pg_temp.use_perfume('pgtap-choose-1', '2000-12-01');
SELECT is(pg_temp.drawn('2001-01-01'), '2 3 4',
  'of seven perfumes used on distinct dates only the three that rested longest are drawn, all of them');
SELECT is((SELECT unused_for_a_year FROM public.choose_daily_perfume('2001-01-01')), 1::bigint,
  'a perfume used within the year leaves the count');

-- Brand gap: perfume 2 moves to brand c, and an ineligible perfume of brand c gets a neighbouring
-- puzzle, so 2 leaves the draw whenever that puzzle is less than the gap away.

UPDATE public.perfumes SET brand_id = (SELECT id FROM public.brands WHERE slug = 'pgtap-choose-c')
WHERE source_record_slug IN ('pgtap-choose-2', 'pgtap-choose-inactive');
SELECT pg_temp.use_perfume('pgtap-choose-inactive', '2000-12-31');
SELECT is(pg_temp.drawn('2001-01-01'), '3 4 5', 'a brand used the day before is skipped');
SELECT is(pg_temp.drawn('2001-01-01', 1), '2 3 4', 'a gap of one day allows the brand again');

UPDATE public.daily_challenges SET challenge_date = '2000-12-26' WHERE challenge_date = '2000-12-31';
SELECT is(pg_temp.drawn('2001-01-01'), '3 4 5', 'a brand used six days before is skipped');
UPDATE public.daily_challenges SET challenge_date = '2000-12-25' WHERE challenge_date = '2000-12-26';
SELECT is(pg_temp.drawn('2001-01-01'), '2 3 4', 'a brand used seven days before is allowed');
UPDATE public.daily_challenges SET challenge_date = '2001-01-02' WHERE challenge_date = '2000-12-25';
SELECT is(pg_temp.drawn('2001-01-01'), '3 4 5', 'a brand used the day after is skipped');
UPDATE public.daily_challenges SET challenge_date = '2001-01-07' WHERE challenge_date = '2001-01-02';
SELECT is(pg_temp.drawn('2001-01-01'), '3 4 5', 'a brand used six days after is skipped');
UPDATE public.daily_challenges SET challenge_date = '2001-01-08' WHERE challenge_date = '2001-01-07';
SELECT is(pg_temp.drawn('2001-01-01'), '2 3 4', 'a brand used seven days after is allowed');

SELECT is(pg_temp.drawn('2001-01-01', 400), '2 3 4',
  'when every brand was used too close, the gap is ignored and the longest rest decides');

-- With a gap of 60 days brand a (used on 2000-12-01) is out and brand c is not, which leaves 2.
UPDATE public.daily_challenges SET challenge_date = '2000-10-01' WHERE challenge_date = '2001-01-08';
SELECT is(pg_temp.drawn('2001-01-01', 60), '2', 'a single candidate is always chosen');

-- Weekday difficulty: eight never-used perfumes share the first place, so all eight stay although
-- a third of the pool is five; of the eight the five closest to the weekday are drawn.

SELECT pg_temp.add_probes('pgtap-choose-d',
  (SELECT array_agg('pgtap-choose-level-' || n ORDER BY n) FROM generate_series(1, 8) AS n),
  false, true, (SELECT array_agg(n / 10.0::double precision ORDER BY n) FROM generate_series(1, 8) AS n),
  '{Bergamot}', true);
SELECT is((SELECT count(*) FROM public.eligible_puzzle_perfumes WHERE last_used IS NULL), 8::bigint,
  'the eight never-used probes are in the pool');
SELECT is(pg_temp.drawn('2001-01-01'), 'level-1 level-2 level-3 level-4 level-5',
  'Monday draws among the five easiest');
SELECT is(pg_temp.drawn('2001-01-07'), 'level-4 level-5 level-6 level-7 level-8',
  'Sunday draws among the five hardest');

-- A third of a pool of fifteen used on distinct dates is five.

SELECT pg_temp.use_perfume('pgtap-choose-level-' || n, date '2000-07-01' + n)
FROM generate_series(1, 8) AS n;
SELECT is((SELECT count(*) FROM public.eligible_puzzle_perfumes WHERE last_used IS NOT NULL), 15::bigint,
  'fifteen used probes are in the pool');
SELECT is(pg_temp.drawn('2001-01-01'), '2 3 4 5 6',
  'of fifteen perfumes only the five that rested longest are drawn, all of them');

-- Adjacent days: a small pool of one brand, all used inside the gap.

UPDATE public.perfumes SET is_uncertain = true
WHERE id IN (SELECT perfume_id FROM public.eligible_puzzle_perfumes);
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-x}', false, true, '{0.1}', '{Bergamot}', true);
SELECT pg_temp.use_perfume('pgtap-choose-x', '2000-12-31');
SELECT is(pg_temp.drawn('2001-01-01'), 'x', 'the only perfume is drawn although it was used the day before');
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-y}', false, true, '{0.2}', '{Bergamot}', true);
SELECT pg_temp.use_perfume('pgtap-choose-y', '2000-12-30');
SELECT is(pg_temp.drawn('2001-01-01'), 'y', 'of two perfumes the one used the day before is never drawn');
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-z}', false, true, '{0.3}', '{Bergamot}', true);
SELECT pg_temp.use_perfume('pgtap-choose-z', '2000-12-29');
SELECT is(pg_temp.drawn('2001-01-01'), 'y z', 'of three perfumes the one used the day before is never drawn');
UPDATE public.daily_challenges SET challenge_date = '2001-01-02' WHERE challenge_date = '2000-12-31';
SELECT is(pg_temp.drawn('2001-01-01'), 'y z', 'of three perfumes the one used the day after is never drawn');

SELECT * FROM finish();
ROLLBACK;
