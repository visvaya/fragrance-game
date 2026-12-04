/**
 * Shared types for the fragrance game.
 */

import type { RateLimited } from "@/lib/rate-limit-error";

/** What the perfume search shows, and how much it leaves out. */
export type SearchResult = {
  /** Matches found but not shown. */
  hiddenCount: number;
  /** True when the search stopped at its limit or matched whole names only (short query). */
  mayHaveMore: boolean;
  suggestions: PerfumeSuggestion[];
};

/** What the search action returns: its result, or its refusal when the caller searches too often. */
export type SearchResponse = RateLimited<SearchResult>;

export type PerfumeSuggestion = {
  brand_masked: string;
  brand_norm: string;
  concentration: string | null;
  display_name: string;
  name: string;
  name_norm: string;
  perfume_id: string;
  raw_year: number | null;
  year: string | null;
};
