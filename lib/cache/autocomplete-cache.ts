/**
 * Redis-based caching layer for autocomplete results
 *
 * Cache key format: autocomplete:v4:{database host}:{query}:{limit}
 * TTL: 300 seconds (dataset changes once daily via cron)
 *
 * The database host scopes the key because the results hold perfume ids of one database: a test
 * run on a local database that shares the production Redis must not swap ids with production.
 */

import { z } from "zod";

import { env } from "@/lib/env";
import { redis } from "@/lib/redis";

import type { PerfumeSuggestion } from "@/lib/types/game";

/** What a cache entry must hold; anything else (a stale format, a foreign writer) is a miss. */
// jscpd:ignore-start -- a run of string fields like other row schemas; each describes its own data
const cachedSuggestionsSchema = z.array(
  z.object({
    brand_masked: z.string(),
    brand_norm: z.string(),
    concentration: z.string().nullable(),
    display_name: z.string(),
    name: z.string(),
    name_norm: z.string(),
    perfume_id: z.string().min(1),
    raw_year: z.number().nullable(),
    year: z.string().nullable(),
  }),
) satisfies z.ZodType<PerfumeSuggestion[]>;
// jscpd:ignore-end

const CACHE_PREFIX = "autocomplete:v4";
const CACHE_TTL = 300; // seconds – perfume dataset refreshes once daily

/**
 * Generates cache key for autocomplete query
 * @param query - Search query (normalized to lowercase for consistency)
 * @param limit - Result limit
 * @returns Cache key string
 */
function getCacheKey(query: string, limit: number): string {
  const normalizedQuery = query.toLowerCase().trim();
  const database = new URL(env.NEXT_PUBLIC_SUPABASE_URL).host;
  return `${CACHE_PREFIX}:${database}:${normalizedQuery}:${limit}`;
}

/**
 * Retrieves cached autocomplete results
 * @param query - Search query
 * @param limit - Number of results requested
 * @returns Cached results or null if not found/error
 */
export async function getCachedAutocomplete(
  query: string,
  limit: number,
): Promise<PerfumeSuggestion[] | null> {
  try {
    const key = getCacheKey(query, limit);
    const value = await redis.get<unknown>(key);
    if (value === null) return null;
    const parsed = cachedSuggestionsSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
  } catch {
    // Graceful degradation: if Redis fails, return null
    return null;
  }
}

/**
 * Stores autocomplete results in cache
 * @param query - Search query
 * @param limit - Number of results
 * @param results - Results to cache
 */
export async function setCachedAutocomplete(
  query: string,
  limit: number,
  results: PerfumeSuggestion[],
): Promise<void> {
  try {
    const key = getCacheKey(query, limit);
    await redis.set(key, results, { ex: CACHE_TTL });
  } catch {
    // Graceful degradation: log but don't throw
  }
}
