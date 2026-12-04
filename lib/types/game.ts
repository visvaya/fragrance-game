/**
 * Shared types for the fragrance game.
 */

/** What the perfume search shows, and how much it leaves out. */
export type SearchResult = {
  /** Matches found but not shown. */
  hiddenCount: number;
  /** True when the search stopped at its limit or matched whole names only (short query). */
  mayHaveMore: boolean;
  suggestions: PerfumeSuggestion[];
};

/**
 * What the search action returns. A refusal is a value, not a throw: production builds replace
 * the message of an error thrown by a server action, so the client could not tell it apart.
 */
export type SearchResponse =
  | { ok: true; value: SearchResult }
  | { error: "rate_limited"; ok: false };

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
