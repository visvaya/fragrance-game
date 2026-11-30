-- pgTAP: a perfume without an illustration joins the puzzle pool only through its five main accords
-- and the switch, and an illustrated perfume not used for a year comes before it.
-- Takes every existing perfume out of the pool, then inserts probes dated around 2001-01-01; all
-- rolled back.
BEGIN;
-- The CI login role does not inherit postgres and cannot use the extensions schema, where
-- supabase test db installs pgTAP for the run; switch to postgres for this transaction.
SET LOCAL ROLE postgres;
SET LOCAL search_path = public, extensions;
SELECT plan(18);

-- Privileges -------------------------------------------------------------------------------------

SELECT ok((SELECT rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename = 'game_settings'),
  'RLS is enabled on game_settings');
SELECT ok(NOT has_any_column_privilege('anon', 'public.game_settings', 'SELECT'), 'anon cannot read the switches');
SELECT ok(NOT has_any_column_privilege('authenticated', 'public.game_settings', 'SELECT'), 'authenticated cannot read the switches');
SELECT ok(has_table_privilege('service_role', 'public.game_settings', 'SELECT'), 'service_role can read the switches');
SELECT is((SELECT count(*) FROM public.game_settings), 1::bigint, 'game_settings holds one row');
SELECT throws_ok($$INSERT INTO public.game_settings DEFAULT VALUES$$, '23505', NULL, 'game_settings takes no second row');
SELECT throws_ok($$INSERT INTO public.game_settings (id) VALUES (false)$$, '23514', NULL, 'game_settings takes no other key');
SELECT ok(NOT has_column_privilege('anon', 'public.perfumes', 'main_accords', 'SELECT')
    AND NOT has_column_privilege('authenticated', 'public.perfumes', 'main_accords', 'SELECT'),
  'client roles cannot read the accords of a perfume');
SELECT hasnt_column('public', 'perfumes_public', 'main_accords', 'the public view does not show the accords');
SELECT hasnt_function('public', 'pick_daily_perfume', 'pick_daily_perfume is gone');

-- Probes -----------------------------------------------------------------------------------------

UPDATE public.perfumes SET is_uncertain = true
WHERE (id IN (SELECT perfume_id FROM public.perfume_assets) OR main_accords IS NOT NULL)
  AND is_uncertain = false;

INSERT INTO public.brands (name, slug)
SELECT slug, slug FROM unnest(ARRAY['pgtap-accord-a', 'pgtap-accord-b', 'pgtap-accord-c']) AS slug;
INSERT INTO public.perfumes (brand_id, name, source_record_slug, is_uncertain, is_active, xsolve_score, top_notes, main_accords)
SELECT b.id, probe.slug, probe.slug, probe.uncertain, true, probe.score, '{Bergamot}', probe.accords
FROM (VALUES
  ('pgtap-accord-a', 'pgtap-accord-five', false, 0.1::double precision, '{Woody,Fresh,Citrus,Green,Spicy}'::text[]),
  ('pgtap-accord-a', 'pgtap-accord-four', false, 0.1, '{Woody,Fresh,Citrus,Green}'),
  ('pgtap-accord-a', 'pgtap-accord-none', false, 0.1, NULL),
  ('pgtap-accord-a', 'pgtap-accord-uncertain', true, 0.1, '{Woody,Fresh,Citrus,Green,Spicy}'),
  ('pgtap-accord-a', 'pgtap-accord-no-score', false, NULL, '{Woody,Fresh,Citrus,Green,Spicy}'),
  ('pgtap-accord-b', 'pgtap-accord-image-new', false, 0.1, NULL),
  ('pgtap-accord-c', 'pgtap-accord-image-old', false, 0.1, NULL)
) AS probe(brand, slug, uncertain, score, accords)
JOIN public.brands AS b ON b.slug = probe.brand;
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
WHERE p.source_record_slug LIKE 'pgtap-accord-image-%';
INSERT INTO public.daily_challenges (challenge_date, challenge_number, perfume_id, seed_hash,
  snapshot_metadata, grace_deadline_at_utc)
SELECT '2000-06-01', 0, p.id, 'pgtap-accord', '{}', '2000-06-01 23:59:59'
FROM public.perfumes AS p WHERE p.source_record_slug = 'pgtap-accord-image-old';

CREATE FUNCTION pg_temp.pool() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(replace(p.source_record_slug, 'pgtap-accord-', '') || CASE WHEN e.has_image THEN ' (image)' ELSE '' END,
    ', ' ORDER BY p.source_record_slug)
  FROM public.eligible_puzzle_perfumes AS e JOIN public.perfumes AS p ON p.id = e.perfume_id;
$$;
-- The distinct perfumes of 100 draws; the draw number makes the planner call the function again.
CREATE FUNCTION pg_temp.drawn() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(DISTINCT replace(p.source_record_slug, 'pgtap-accord-', ''), ' ')
  FROM generate_series(1, 100) AS draw
  CROSS JOIN LATERAL public.choose_daily_perfume('2001-01-01'::date + 0 * draw) AS choice
  JOIN public.perfumes AS p ON p.id = choice.perfume_id;
$$;

-- Pool -------------------------------------------------------------------------------------------

SELECT is((SELECT count(*) FROM public.perfumes WHERE source_record_slug LIKE 'pgtap-accord-%'), 7::bigint,
  'the seven probe perfumes exist');
UPDATE public.game_settings SET accord_puzzles_enabled = false;
SELECT is(pg_temp.pool(), 'image-new (image), image-old (image)', 'switched off, the pool holds illustrated perfumes only');
SELECT is(pg_temp.drawn(), 'image-new image-old', 'switched off, both illustrated perfumes are drawn');
UPDATE public.game_settings SET accord_puzzles_enabled = true;
SELECT is(pg_temp.pool(), 'five, image-new (image), image-old (image)',
  'switched on, a certain, scored perfume with five accords joins the pool');

-- Order ------------------------------------------------------------------------------------------

SELECT is(pg_temp.drawn(), 'image-new', 'an illustrated perfume not used for a year comes first');
SELECT is((SELECT unused_for_a_year FROM public.choose_daily_perfume('2001-01-01')), 2::bigint,
  'the unused count covers both kinds of puzzle');
INSERT INTO public.daily_challenges (challenge_date, challenge_number, perfume_id, seed_hash,
  snapshot_metadata, grace_deadline_at_utc)
SELECT '2000-12-30', 0, p.id, 'pgtap-accord', '{}', '2000-12-30 23:59:59'
FROM public.perfumes AS p WHERE p.source_record_slug = 'pgtap-accord-image-new';
SELECT is(pg_temp.drawn(), 'five image-old', 'illustrated perfumes used within the year rank by rest again');
UPDATE public.daily_challenges SET challenge_date = '2000-12-31'
WHERE seed_hash = 'pgtap-accord' AND challenge_date = '2000-06-01';
SELECT is(pg_temp.drawn(), 'five', 'a perfume with accords is drawn while the illustrated ones are too recent');

SELECT * FROM finish();
ROLLBACK;
