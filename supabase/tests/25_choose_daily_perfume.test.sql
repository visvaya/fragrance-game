-- pgTAP: choose_daily_perfume takes the eligible perfume used longest ago, keeps a brand apart,
-- follows the weekday difficulty and is callable by the service role only.
-- Takes every existing perfume out of the pool, then inserts probe brands, perfumes and challenges
-- dated around 2001-01-01 (a Monday, long before the first real puzzle); all rolled back.
BEGIN;
-- The CI login role does not inherit postgres and cannot use the extensions schema, where
-- supabase test db installs pgTAP for the run; switch to postgres for this transaction.
SET LOCAL ROLE postgres;
SET LOCAL search_path = public, extensions;
SELECT plan(29);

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

-- Three eligible probes and one probe per broken rule.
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
-- The slug of the chosen perfume.
CREATE FUNCTION pg_temp.chosen(day date, gap integer DEFAULT 7) RETURNS text LANGUAGE sql AS $$
  SELECT p.source_record_slug
  FROM public.choose_daily_perfume(day, gap) AS choice
  JOIN public.perfumes AS p ON p.id = choice.perfume_id;
$$;

SELECT pg_temp.add_probes('pgtap-choose-a', '{pgtap-choose-never}', false, true, '{0.9}', '{Bergamot}', true);
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-old}', false, true, '{0.5}', '{Bergamot}', true);
SELECT pg_temp.add_probes('pgtap-choose-c', '{pgtap-choose-recent}', false, true, '{0.1}', '{Bergamot}', true);
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-uncertain}', true, true, '{0.5}', '{Bergamot}', true);
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-inactive}', false, false, '{0.5}', '{Bergamot}', true);
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-no-score}', false, true, '{NULL}', '{Bergamot}', true);
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-empty-notes}', false, true, '{0.5}', '{}', true);
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-null-notes}', false, true, '{0.5}', NULL, true);
SELECT pg_temp.add_probes('pgtap-choose-b', '{pgtap-choose-no-assets}', false, true, '{0.5}', '{Bergamot}', false);
-- 2000-01-02 is exactly 365 days before 2001-01-01.
SELECT pg_temp.use_perfume('pgtap-choose-old', '1999-06-01');
SELECT pg_temp.use_perfume('pgtap-choose-old', '2000-01-01');
SELECT pg_temp.use_perfume('pgtap-choose-recent', '2000-01-02');

SELECT is(
  (SELECT count(*) FROM public.perfumes AS p
   LEFT JOIN public.perfume_assets AS pa ON pa.perfume_id = p.id
   WHERE p.source_record_slug LIKE 'pgtap-choose-%'
     AND (pa.perfume_id IS NOT NULL OR p.source_record_slug = 'pgtap-choose-no-assets')),
  9::bigint,
  'the nine probe perfumes exist, each with assets except the image-less one'
);
SELECT is((SELECT count(*) FROM public.daily_challenges WHERE seed_hash = 'pgtap-choose'), 3::bigint,
  'the three probe challenges exist');
SELECT results_eq(
  $$SELECT p.source_record_slug, e.last_used, e.xsolve_score, e.brand_id = p.brand_id
    FROM public.eligible_puzzle_perfumes AS e JOIN public.perfumes AS p ON p.id = e.perfume_id
    ORDER BY e.last_used NULLS FIRST$$,
  $$VALUES ('pgtap-choose-never', NULL::date, 0.9::double precision, true),
           ('pgtap-choose-old', '2000-01-01', 0.5, true),
           ('pgtap-choose-recent', '2000-01-02', 0.1, true)$$,
  'the pool holds only the eligible perfumes, each with the date of its latest challenge'
);

-- Least recent use -------------------------------------------------------------------------------

SELECT is(pg_temp.chosen('2001-01-01'), 'pgtap-choose-never', 'a never-used perfume comes before a used one');
SELECT results_eq(
  $$SELECT xsolve_score, unused_for_a_year FROM public.choose_daily_perfume('2001-01-01')$$,
  $$VALUES (0.9::double precision, 2::bigint)$$,
  'returns the score and counts the perfumes never used or used more than 365 days before'
);
SELECT pg_temp.use_perfume('pgtap-choose-never', '2000-12-20');
SELECT is(pg_temp.chosen('2001-01-01'), 'pgtap-choose-old', 'the perfume used longest ago is chosen');
SELECT is((SELECT unused_for_a_year FROM public.choose_daily_perfume('2001-01-01')), 1::bigint,
  'a perfume used within the year leaves the count');

-- Brand gap: another perfume of the oldest perfume's brand gets the neighbouring puzzle ----------

SELECT pg_temp.use_perfume('pgtap-choose-inactive', '2000-12-31');
SELECT is(pg_temp.chosen('2001-01-01'), 'pgtap-choose-recent', 'a brand used the day before is skipped');
SELECT is(pg_temp.chosen('2001-01-01', 1), 'pgtap-choose-old', 'a gap of one day allows the brand again');

UPDATE public.daily_challenges SET challenge_date = '2000-12-26' WHERE challenge_date = '2000-12-31';
SELECT is(pg_temp.chosen('2001-01-01'), 'pgtap-choose-recent', 'a brand used six days before is skipped');
UPDATE public.daily_challenges SET challenge_date = '2000-12-25' WHERE challenge_date = '2000-12-26';
SELECT is(pg_temp.chosen('2001-01-01'), 'pgtap-choose-old', 'a brand used seven days before is allowed');
UPDATE public.daily_challenges SET challenge_date = '2001-01-02' WHERE challenge_date = '2000-12-25';
SELECT is(pg_temp.chosen('2001-01-01'), 'pgtap-choose-recent', 'a brand used the day after is skipped');
UPDATE public.daily_challenges SET challenge_date = '2001-01-07' WHERE challenge_date = '2001-01-02';
SELECT is(pg_temp.chosen('2001-01-01'), 'pgtap-choose-recent', 'a brand used six days after is skipped');
UPDATE public.daily_challenges SET challenge_date = '2001-01-08' WHERE challenge_date = '2001-01-07';
SELECT is(pg_temp.chosen('2001-01-01'), 'pgtap-choose-old', 'a brand used seven days after is allowed');

SELECT is(pg_temp.chosen('2001-01-01', 400), 'pgtap-choose-old',
  'when every brand was used too close, the gap is ignored and the oldest perfume is chosen');

-- Weekday difficulty: eight never-used perfumes, so the five closest are the easiest on Monday and
-- the hardest on Sunday. The draw number in the argument makes the planner call the function again
-- for every draw.

SELECT pg_temp.add_probes('pgtap-choose-d',
  (SELECT array_agg('pgtap-choose-level-' || n ORDER BY n) FROM generate_series(1, 8) AS n),
  false, true, (SELECT array_agg(n / 10.0::double precision ORDER BY n) FROM generate_series(1, 8) AS n),
  '{Bergamot}', true);
SELECT is((SELECT count(*) FROM public.eligible_puzzle_perfumes WHERE last_used IS NULL), 8::bigint,
  'the eight never-used probes are in the pool');
SELECT results_eq(
  $$SELECT DISTINCT pick.xsolve_score FROM generate_series(1, 300) AS draw
    CROSS JOIN LATERAL public.choose_daily_perfume('2001-01-01'::date + 0 * draw) AS pick ORDER BY 1$$,
  $$SELECT n / 10.0::double precision FROM generate_series(1, 5) AS n$$,
  'Monday draws among the five easiest'
);
SELECT results_eq(
  $$SELECT DISTINCT pick.xsolve_score FROM generate_series(1, 300) AS draw
    CROSS JOIN LATERAL public.choose_daily_perfume('2001-01-07'::date + 0 * draw) AS pick ORDER BY 1$$,
  $$SELECT n / 10.0::double precision FROM generate_series(4, 8) AS n$$,
  'Sunday draws among the five hardest'
);

SELECT * FROM finish();
ROLLBACK;
