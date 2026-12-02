-- pgTAP: the multi-word search checks each distinct word once and at most eight of them, the
-- longest first, migration 20261202230000_search_word_cap.
BEGIN;
-- The CI login role does not inherit postgres and cannot use the extensions schema, where
-- supabase test db installs pgTAP for the run; switch to postgres for this transaction.
SET LOCAL ROLE postgres;
SET LOCAL search_path = public, extensions;
SELECT plan(6);

SELECT is(
  public.search_words('a a a b a'),
  ARRAY['a', 'b'],
  'a repeated word is checked once'
);

SELECT is(
  public.search_words('j aa b c d e f g h i'),
  ARRAY['aa', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
  'at most eight words are checked, the longest first'
);

SELECT is(
  public.search_words(''),
  ARRAY[]::text[],
  'an empty query has no words'
);

SELECT ok(
  NOT has_function_privilege('anon', 'public.search_words(text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.search_words(text)', 'EXECUTE'),
  'client roles cannot call search_words'
);

-- The seed and production both hold Blood Orange & Basil (03_search_function).
SELECT set_eq(
  $$SELECT id FROM public.search_perfumes_unaccent_v2('blood orange basil blood basil', 10000)$$,
  $$SELECT id FROM public.search_perfumes_unaccent_v2('blood orange basil', 10000)$$,
  'repeating a word does not change the results'
);

-- The timeout applies from the next top-level statement on, so it is set before the assertion
-- and cleared after it.
SET LOCAL statement_timeout = '3s';
SELECT lives_ok(
  format(
    $$SELECT count(*) FROM public.search_perfumes_unaccent_v2(%L, 30)$$,
    btrim(repeat('a ', 50))
  ),
  'a long query of repeated words finishes within three seconds'
);
SET LOCAL statement_timeout = 0;

SELECT * FROM finish();
ROLLBACK;
