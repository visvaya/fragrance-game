import { webcrypto } from "node:crypto";
import { format } from "node:util";

import "@testing-library/jest-dom";
import { afterEach, vi } from "vitest";

// Allow server-only modules to be imported in the jsdom test environment
vi.mock("server-only", () => ({}));

// Mock Next.js server APIs not available in jsdom
vi.mock("next/headers", () => ({
  cookies: vi.fn().mockReturnValue({
    delete: vi.fn(),
    get: vi.fn(),
    getAll: vi.fn().mockReturnValue([]),
    has: vi.fn().mockReturnValue(false),
    set: vi.fn(),
  }),
  headers: vi.fn().mockReturnValue(new Headers()),
}));

// ==================== Console Guard ====================

// An unexpected console error or warning fails the test that caused it, so new ones do not pile up
// unread. A test that expects one silences it: vi.spyOn(console, "error").mockReturnValue(undefined).
const unexpectedOutput: string[] = [];
const guardConsole = () => {
  for (const method of ["error", "warn"] as const) {
    // eslint-disable-next-line fp/no-mutation -- the guard replaces the global method
    console[method] = (...values: unknown[]) => {
      // eslint-disable-next-line fp/no-mutating-methods -- collects the output of one test
      unexpectedOutput.push(`console.${method}: ${format(...values)}`);
    };
  }
};
guardConsole();
afterEach(() => {
  guardConsole();
  // eslint-disable-next-line fp/no-mutating-methods -- empties the list for the next test
  const found = unexpectedOutput.splice(0);
  if (found.length > 0) {
    throw new Error(`Unexpected console output:\n${found.join("\n")}`);
  }
});

// ==================== Browser API Mocks ====================

// Mock crypto for nonce generation and Next.js / Supabase internals
// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- globalThis.crypto may be undefined in jsdom environment
if (!globalThis.crypto) {
  // @ts-expect-error - webcrypto is a compatible subset of Crypto
  // eslint-disable-next-line fp/no-mutation -- required to mock browser API
  globalThis.crypto = webcrypto;
}

// eslint-disable-next-line fp/no-mutating-methods -- Object.defineProperty required for browser API mocking
Object.defineProperty(globalThis, "matchMedia", {
  value: (query: string) => ({
    addEventListener: vi.fn(),
    addListener: vi.fn(),
    dispatchEvent: vi.fn(),
    matches: false,
    media: query,
    onchange: null,
    removeEventListener: vi.fn(),
    removeListener: vi.fn(),
  }),
  writable: true,
});

// jsdom has no scrollTo and reports every call.
// eslint-disable-next-line fp/no-mutating-methods -- Object.defineProperty required for browser API mocking
Object.defineProperty(globalThis, "scrollTo", {
  configurable: true,
  value: vi.fn(),
  writable: true,
});

// ==================== Global Mocks ====================

// Mock Redis and Ratelimit
vi.mock("@upstash/redis", () => ({
  Redis: {
    fromEnv: vi.fn().mockReturnValue({
      exec: vi.fn().mockResolvedValue([]),
      pipeline: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue([]),
        expire: vi.fn().mockReturnThis(),
        incr: vi.fn().mockReturnThis(),
      }),
    }),
  },
}));

vi.mock("@upstash/ratelimit", () => {
  class Ratelimit {
    static readonly slidingWindow = vi.fn().mockReturnValue({});
    static readonly fixedWindow = vi.fn().mockReturnValue({});
    static readonly tokenBucket = vi.fn().mockReturnValue({});
    limit = vi.fn().mockResolvedValue({
      limit: 10,
      remaining: 9,
      reset: Date.now() + 60_000,
      success: true,
    });
  }
  return { Ratelimit };
});

// ==================== Mock Factories ====================

/**
 * Creates a mock Supabase client for testing.
 * Provides default implementations that can be overridden via the overrides parameter.
 * @example
 * const mockClient = createMockSupabaseClient({
 *   from: vi.fn().mockReturnValue({
 *     select: vi.fn().mockResolvedValue({ data: [mockData], error: null })
 *   })
 * });
 */
export function createMockSupabaseClient(
  overrides: Record<string, unknown> = {},
) {
  const mockClient = {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: "7e57c10b-58cc-4372-a567-0e02b2c3d470" } },
        error: null,
      }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
    delete: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
    select: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data: null, error: null }),
    storage: {
      from: vi.fn().mockReturnThis(),
      getPublicUrl: vi.fn().mockReturnValue({
        data: { publicUrl: "https://example.com/test-image.jpg" },
      }),
      upload: vi.fn().mockResolvedValue({ data: null, error: null }),
    },
    update: vi.fn().mockReturnThis(),
    ...overrides,
  };

  return mockClient;
}

/**
 * Creates a mock game session for testing.
 * Represents a user's active game session with guesses and state.
 * @example
 * const session = createMockGameSession({
 *   guesses: [{ brandName: "Chanel", isCorrect: false, ... }],
 *   imageUrl: "/custom-image.jpg"
 * });
 */
export function createMockGameSession(overrides: Record<string, unknown> = {}) {
  return {
    graceDeadline: "2026-02-13T00:00:00Z",
    guesses: [],
    imageUrl: "https://example.com/perfume-image.jpg",
    nonce: "nonce-test-abc",
    sessionId: "123e4567-e89b-12d3-a456-426614174000",
    ...overrides,
  };
}

/**
 * Creates a mock daily challenge for testing.
 * Represents the daily perfume guessing challenge with all clues.
 * @example
 * const challenge = createMockChallenge({
 *   clues: {
 *     brand: "Dior",
 *     year: 1985,
 *     notes: { top: ["Bergamot"], heart: ["Jasmine"], base: ["Vanilla"] }
 *   }
 * });
 */
export function createMockChallenge(overrides: Record<string, unknown> = {}) {
  return {
    challenge_date: "2026-02-12",
    clues: {
      brand: "Chanel",
      concentration: "Parfum",
      gender: "Female",
      isLinear: false,
      notes: {
        base: ["Vanilla", "Sandalwood", "Vetiver"],
        heart: ["Jasmine", "Rose", "Lily of the Valley"],
        top: ["Aldehydes", "Neroli", "Ylang-Ylang"],
      },
      perfumer: "Ernest Beaux",
      xsolve: 100,
      year: 1921,
    },
    grace_deadline_at_utc: "2026-02-13T00:00:00Z",
    id: "550e8400-e29b-41d4-a716-446655440000",
    mode: "daily",
    snapshot_metadata: {},
    ...overrides,
  };
}

/**
 * Creates a mock guess history item for testing.
 * Represents a single guess attempt with feedback.
 * @example
 * const guess = createMockGuessHistoryItem({
 *   brandName: "Dior",
 *   isCorrect: false,
 *   feedback: { brandMatch: false, yearDirection: "higher", ... }
 * });
 */
export function createMockGuessHistoryItem(
  overrides: Record<string, unknown> = {},
) {
  return {
    brandName: "Test Brand",
    feedback: {
      allNotesMatch: false,
      brandMatch: false,
      perfumerMatch: "none" as const,
      yearDirection: "higher" as const,
      yearMatch: "wrong" as const,
    },
    isCorrect: false,
    perfumeId: "f47ac10b-58cc-4372-a567-0e02b2c3d470",
    perfumeName: "Test Perfume",
    timestamp: new Date().toISOString(),
    ...overrides,
  };
}

/**
 * Creates a mock perfume for testing autocomplete/search.
 * Represents a perfume entity from the database.
 * @example
 * const perfume = createMockPerfume({
 *   name: "Sauvage",
 *   brand: "Dior",
 *   year: 2015
 * });
 */
export function createMockPerfume(overrides: Record<string, unknown> = {}) {
  return {
    brand: "Chanel",
    concentration: "Parfum",
    gender: "Female",
    id: "f47ac10b-58cc-4372-a567-0e02b2c3d471",
    name: "No. 5",
    notes_base: ["Vanilla", "Sandalwood"],
    notes_heart: ["Jasmine", "Rose"],
    notes_top: ["Aldehydes", "Neroli"],
    perfumer: "Ernest Beaux",
    year: 1921,
    ...overrides,
  };
}
