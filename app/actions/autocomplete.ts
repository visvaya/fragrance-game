"use server";

import { trackEvent } from "@/lib/analytics-server";
import {
  getCachedAutocomplete,
  setCachedAutocomplete,
} from "@/lib/cache/autocomplete-cache";
import { getClientIp } from "@/lib/client-ip";
import { MAX_GUESSES } from "@/lib/constants";
import { createMemoryLimiter } from "@/lib/memory-rate-limit";
import { isRateLimitError } from "@/lib/rate-limit-error";
import { checkRateLimit } from "@/lib/redis";
import {
  type FragranceRow,
  rankSuggestions,
  remaskSuggestions,
  searchKey,
  selectSuggestions,
  toSuggestions,
} from "@/lib/game/suggestions";
import { createAdminClient } from "@/lib/supabase/server";
import { getRequestUser } from "@/lib/supabase/request-user";
import { autocompleteSchema } from "@/lib/validations/game.schema";

import type { SearchResponse } from "@/lib/types/game";

/**
 * Searches per address and minute that this server instance answers at all, cached or not. A
 * player sends at most about 17 a minute (PostHog, 30 days to 2026-12-03), so several players
 * behind one address stay well below it; it keeps cache hits from spending the Redis quota.
 */
const SEARCHES_PER_ADDRESS = { requests: 120, windowMs: 60_000 };

const isSearchAllowed = createMemoryLimiter(() => Date.now());

const NOTHING_FOUND: SearchResponse = {
  ok: true,
  value: { hiddenCount: 0, mayHaveMore: false, suggestions: [] },
};

const RATE_LIMITED: SearchResponse = { error: "rate_limited", ok: false };

/**
 * Applies per-user (authenticated) or per-IP (anonymous) rate limiting for autocomplete.
 * Anonymous requests are limited more strictly to deter scraping.
 * @returns False when the caller has exceeded its limit.
 */
async function isWithinRateLimit(
  user: { id: string } | null,
): Promise<boolean> {
  try {
    await (user
      ? checkRateLimit("autocomplete", user.id)
      : checkRateLimit("autocomplete_anon", await getClientIp()));
    return true;
  } catch (error) {
    if (isRateLimitError(error)) return false;
    throw error;
  }
}

/**
 * Searches for perfumes matching the given query string.
 * @param query - The string query to search for.
 * @param sessionId - Optional session string for tracking anonymous queries.
 * @param currentAttempt - The player's current attempt number (used for brand masking logic).
 * @returns The suggestions to show and how many matches stay hidden, or a refusal when the
 *   caller searches too often.
 */
export async function searchPerfumes(
  query: string,
  sessionId?: string,
  currentAttempt?: number,
): Promise<SearchResponse> {
  // 1. Input Validation
  const result = autocompleteSchema.safeParse({ query, sessionId });

  if (!result.success) {
    return NOTHING_FOUND;
  }

  const { query: validatedQuery, sessionId: validatedSessionId } = result.data;

  // 2. Brand Masking Sync
  const attemptsCount = currentAttempt ?? 0;
  const isLastAttempt = currentAttempt === MAX_GUESSES;
  const dbLimit = isLastAttempt ? 50 : 30;

  // 3. Per-address limit in memory, before the cache read spends a Redis command.
  if (!isSearchAllowed("search", await getClientIp(), SEARCHES_PER_ADDRESS)) {
    return RATE_LIMITED;
  }

  // 4. Redis Cache – checked BEFORE auth (saves ~50-100ms on cache hit)
  const nq = searchKey(validatedQuery);
  const search = { isLastAttempt, limit: dbLimit };
  const cached = await getCachedAutocomplete(validatedQuery, dbLimit);

  if (cached) {
    const found = selectSuggestions(
      rankSuggestions(remaskSuggestions(cached, attemptsCount), nq),
      nq,
      search,
    );

    // Fire-and-forget analytics
    void trackEvent(
      "autocomplete_performance_v2",
      {
        attempt: currentAttempt,
        cache_hit: true,
        has_results: found.suggestions.length > 0,
        hidden_count: found.hiddenCount,
        query: validatedQuery,
        results_count: cached.length,
        search_time_ms: 0,
        shown_count: found.suggestions.length,
      },
      sessionId ?? "anonymous",
    );

    return { ok: true, value: found };
  }

  // 5. Cache miss – auth + rate limit
  const { user } = await getRequestUser();

  if (!(await isWithinRateLimit(user))) return RATE_LIMITED;

  // 6. Database Query
  const startTime = performance.now();

  // The service role runs the search, so client roles need no EXECUTE on it and a direct REST
  // call cannot skip the user check and rate limit above.
  const dbResult = (await createAdminClient().rpc(
    "search_perfumes_unaccent_v2",
    {
      limit_count: dbLimit,
      search_query: validatedQuery,
    },
  )) as { data: FragranceRow[] | null; error: { message: string } | null };

  const perfumes = dbResult.data;
  const dbError = dbResult.error;
  const searchTime = performance.now() - startTime;

  if (dbError) {
    console.error("Autocomplete DB Error:", dbError);
    void trackEvent(
      "autocomplete_error",
      {
        attempt: currentAttempt,
        error: dbError.message,
        query: validatedQuery,
      },
      user?.id ?? validatedSessionId ?? "anonymous",
    );
    // An empty list would read as "no results"; the client shows a search error instead.
    throw new Error("Perfume search failed");
  }

  if (!perfumes) return NOTHING_FOUND;

  // 7. Transform and rank; the cache keeps the whole ranked list, re-masked per attempt on a hit.
  const ranked = rankSuggestions(toSuggestions(perfumes, attemptsCount), nq);
  if (ranked.length > 0)
    void setCachedAutocomplete(validatedQuery, dbLimit, ranked);
  const found = selectSuggestions(ranked, nq, search);

  void trackEvent(
    "autocomplete_performance_v2",
    {
      attempt: currentAttempt,
      cache_hit: false,
      has_results: perfumes.length > 0,
      hidden_count: found.hiddenCount,
      query: validatedQuery,
      results_count: perfumes.length,
      search_time_ms: Math.round(searchTime),
      shown_count: found.suggestions.length,
    },
    user?.id ?? validatedSessionId ?? "anonymous",
  );

  return { ok: true, value: found };
}

export { type PerfumeSuggestion } from "@/lib/types/game";
