/**
 * Tests for SSR / lazy-init functions in game-actions.ts:
 *   - getDailyChallengeSSR  (unstable_cache wrapped)
 *   - getDailyStep1ImageUrl (unstable_cache wrapped)
 *   - getPlayerDailySession
 *   - initializeAndGuess   (Zod validation + delegation)
 *   - initializeAndSkip    (Zod validation + delegation)
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { ZodError } from "zod";

// Like Next's data cache: keeps what the function returns and nothing when it throws. Emptied
// before each test.
const cacheStore = vi.hoisted(() => new Map<string, unknown>());
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  unstable_cache:
    (
      function_: (...arguments_: unknown[]) => Promise<unknown>,
      keyParts: string[],
    ) =>
    async (...arguments_: unknown[]) => {
      const key = JSON.stringify([keyParts, arguments_]);
      if (cacheStore.has(key)) return cacheStore.get(key);
      const value = await function_(...arguments_);
      cacheStore.set(key, value);
      return value;
    },
}));
beforeEach(() => cacheStore.clear());

vi.mock("@/lib/supabase/server", () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => ({
  captureException: vi.fn(),
  setUser: vi.fn(),
}));

vi.mock("@/lib/redis", () => ({
  checkRateLimit: vi.fn().mockResolvedValue(true),
}));

vi.mock("@/lib/analytics-server", () => ({
  identifyUser: vi.fn(),
  trackEvent: vi.fn(),
}));

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_ASSETS_HOST: "assets.test.com",
    NODE_ENV: "test",
  },
}));

import * as Sentry from "@sentry/nextjs";

import { checkRateLimit } from "@/lib/redis";
import { createAdminClient, createClient } from "@/lib/supabase/server";

import {
  getDailyChallengeSSR,
  getDailyStep1ImageUrl,
  getPlayerDailySession,
  initializeAndGuess,
  initializeGame,
  initializeAndSkip,
} from "../game-actions";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Thenable chain that resolves when awaited or when .single() / .maybeSingle() called */
function makeChain(value: unknown) {
  const p = Promise.resolve(value);
  const chain: Record<string, unknown> = {};
  chain["select"] = vi.fn().mockReturnValue(chain);
  chain["eq"] = vi.fn().mockReturnValue(chain);
  chain["limit"] = vi.fn().mockReturnValue(chain);
  chain["single"] = vi.fn().mockResolvedValue(value);
  chain["maybeSingle"] = vi.fn().mockResolvedValue(value);
  // eslint-disable-next-line unicorn/no-thenable -- necessary for Supabase chain mocking
  chain["then"] = p.then.bind(p);
  chain["catch"] = p.catch.bind(p);
  chain["finally"] = p.finally.bind(p);
  return chain;
}

const TODAY = new Date().toISOString().slice(0, 10);
const VALID_CHALLENGE_ID = "550e8400-e29b-41d4-a716-446655440000";
const VALID_PERFUME_ID = "f47ac10b-58cc-4372-a567-0e02b2c3d471";

// ---------------------------------------------------------------------------
// getDailyChallengeSSR
// ---------------------------------------------------------------------------

describe("getDailyChallengeSSR", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns null when challenge not found (PGRST116)", async () => {
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockReturnValue(
        makeChain({
          data: null,
          error: { code: "PGRST116", message: "Not found" },
        }),
      ),
    } as never);

    const result = await getDailyChallengeSSR(TODAY);

    expect(result).toBeNull();
  });

  it("returns null on non-PGRST116 error", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi
        .fn()
        .mockReturnValue(
          makeChain({ data: null, error: { code: "500", message: "DB down" } }),
        ),
    } as never);

    const result = await getDailyChallengeSSR(TODAY);

    expect(result).toBeNull();
  });

  it("returns null when data.id is null", async () => {
    let callCount = 0;
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          return makeChain({
            data: {
              challenge_date: TODAY,
              grace_deadline_at_utc: "2026-04-02T00:00:00Z",
              id: null,
              mode: "daily",
              snapshot_metadata: {},
            },
            error: null,
          });
        }
        return makeChain({ data: null, error: null });
      }),
    } as never);

    const result = await getDailyChallengeSSR(TODAY);

    expect(result).toBeNull();
  });

  it("returns null when challengePrivate not found", async () => {
    let callCount = 0;
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          // daily_challenges_public
          return makeChain({
            data: {
              challenge_date: TODAY,
              grace_deadline_at_utc: "2026-04-02T00:00:00Z",
              id: VALID_CHALLENGE_ID,
              mode: "daily",
              snapshot_metadata: {},
            },
            error: null,
          });
        }
        // daily_challenges → no data
        return makeChain({ data: null, error: null });
      }),
    } as never);

    const result = await getDailyChallengeSSR(TODAY);

    expect(result).toBeNull();
  });

  it("returns null when perfume xsolve_score is null", async () => {
    let callCount = 0;
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          return makeChain({
            data: {
              challenge_date: TODAY,
              grace_deadline_at_utc: "2026-04-02T00:00:00Z",
              id: VALID_CHALLENGE_ID,
              mode: "daily",
              snapshot_metadata: {},
            },
            error: null,
          });
        }
        if (callCount === 2) {
          return makeChain({
            data: { perfume_id: VALID_PERFUME_ID },
            error: null,
          });
        }
        // perfumes – xsolve_score is null
        return makeChain({
          data: {
            base_notes: [],
            brands: { name: "Dior" },
            concentrations: { name: "EDP" },
            gender: "Male",
            is_linear: false,
            middle_notes: [],
            perfumers: ["Creator"],
            release_year: 2015,
            top_notes: [],
            xsolve_score: null,
          },
          error: null,
        });
      }),
    } as never);

    const result = await getDailyChallengeSSR(TODAY);

    expect(result).toBeNull();
  });

  it.each([
    { expected: 80, snapshot: {}, source: "the live score" },
    { expected: 0.3, snapshot: { xsolve: 0.3 }, source: "the stored score" },
  ])(
    "returns full challenge on success, scored by $source",
    async ({ expected, snapshot }) => {
      vi.mocked(createAdminClient).mockReturnValue(
        challengeClient(snapshot) as never,
      );

      const result = await getDailyChallengeSSR(TODAY);

      expect(result).not.toBeNull();
      expect(result).not.toHaveProperty("clues");
      expect(JSON.stringify(result)).not.toMatch(/Dior|Bergamot|2015/);
      expect(result?.revealed.brand).toBe("?????");
      expect(result?.revealed.gender).toBeNull();
      expect(result?.xsolve).toBe(expected);
    },
  );

  it("keeps no failure in the cache, so the next request loads the challenge", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockReturnValue(
        makeChain({
          data: null,
          error: { message: "name resolution failed" },
        }),
      ),
    } as never);
    expect(await getDailyChallengeSSR(TODAY)).toBeNull();

    vi.mocked(createAdminClient).mockReturnValue(challengeClient({}) as never);

    const recovered = await getDailyChallengeSSR(TODAY);
    expect(recovered?.id).toBe(VALID_CHALLENGE_ID);
  });

  it("returns null instead of throwing when loading fails unexpectedly", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockImplementation(() => {
        throw new Error("fetch failed");
      }),
    } as never);

    await expect(getDailyChallengeSSR(TODAY)).resolves.toBeNull();
  });
});

/** A service-role client whose three reads return today's challenge, its perfume id and the perfume. */
function challengeClient(snapshot: Record<string, unknown>) {
  let callCount = 0;
  return {
    from: vi.fn().mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return makeChain({
          data: {
            challenge_date: TODAY,
            grace_deadline_at_utc: "2026-04-02T00:00:00Z",
            id: VALID_CHALLENGE_ID,
            mode: "daily",
            snapshot_metadata: snapshot,
          },
          error: null,
        });
      }
      if (callCount === 2) {
        return makeChain({
          data: { perfume_id: VALID_PERFUME_ID },
          error: null,
        });
      }
      return makeChain({
        data: {
          base_notes: ["Vanilla"],
          brands: { name: "Dior" },
          concentrations: { name: "EDP" },
          gender: "Male",
          is_linear: false,
          middle_notes: ["Rose"],
          perfumers: ["Creator"],
          release_year: 2015,
          top_notes: ["Bergamot"],
          xsolve_score: 80,
        },
        error: null,
      });
    }),
  };
}

// ---------------------------------------------------------------------------
// getDailyStep1ImageUrl
// ---------------------------------------------------------------------------

describe("getDailyStep1ImageUrl", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns null when challenge not found", async () => {
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockReturnValue(makeChain({ data: null, error: null })),
    } as never);

    const result = await getDailyStep1ImageUrl(TODAY);

    expect(result).toBeNull();
  });

  it("returns null when perfume assets not found", async () => {
    let callCount = 0;
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          return makeChain({
            data: { perfume_id: VALID_PERFUME_ID },
            error: null,
          });
        }
        return makeChain({ data: null, error: null });
      }),
    } as never);

    const result = await getDailyStep1ImageUrl(TODAY);

    expect(result).toBeNull();
  });

  it("returns null when image_key_step_1 is missing", async () => {
    let callCount = 0;
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          return makeChain({
            data: { perfume_id: VALID_PERFUME_ID },
            error: null,
          });
        }
        return makeChain({ data: { image_key_step_1: null }, error: null });
      }),
    } as never);

    const result = await getDailyStep1ImageUrl(TODAY);

    expect(result).toBeNull();
  });

  it("returns full URL with configured assets host on success", async () => {
    let callCount = 0;
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          return makeChain({
            data: { perfume_id: VALID_PERFUME_ID },
            error: null,
          });
        }
        return makeChain({
          data: { image_key_step_1: "perfumes/abc/step1.jpg" },
          error: null,
        });
      }),
    } as never);

    const result = await getDailyStep1ImageUrl(TODAY);

    expect(result).toBe("https://assets.test.com/perfumes/abc/step1.jpg");
  });

  it("returns null on unexpected exception (graceful fallback)", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockImplementation(() => {
        throw new Error("Unexpected failure");
      }),
    } as never);

    const result = await getDailyStep1ImageUrl(TODAY);

    expect(result).toBeNull();
    expect(Sentry.captureException).toHaveBeenLastCalledWith(
      expect.objectContaining({ message: "Unexpected failure" }),
    );
  });

  it("keeps no failed lookup in the cache, so the next request finds the image", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockReturnValue(
        makeChain({
          data: null,
          error: { message: "name resolution failed" },
        }),
      ),
    } as never);
    expect(await getDailyStep1ImageUrl(TODAY)).toBeNull();

    let callCount = 0;
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockImplementation(() => {
        callCount++;
        return makeChain(
          callCount === 1
            ? { data: { perfume_id: VALID_PERFUME_ID }, error: null }
            : {
                data: { image_key_step_1: "perfumes/abc/step1.jpg" },
                error: null,
              },
        );
      }),
    } as never);

    expect(await getDailyStep1ImageUrl(TODAY)).toBe(
      "https://assets.test.com/perfumes/abc/step1.jpg",
    );
  });
});

describe("getDailyChallengeSSR during a database failure", () => {
  it("answers null and reports the failure", async () => {
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockReturnValue(
        makeChain({
          data: null,
          error: { code: "57014", message: "statement timeout" },
        }),
      ),
    } as never);
    vi.spyOn(console, "error").mockReturnValueOnce();

    expect(await getDailyChallengeSSR(TODAY)).toBeNull();

    expect(Sentry.captureException).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message: "Failed to fetch the daily challenge: statement timeout",
      }),
    );
  });

  it("reports a failed read of the puzzle's picture", async () => {
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn((table: string) =>
        makeChain(
          table === "daily_challenges"
            ? { data: { perfume_id: VALID_PERFUME_ID }, error: null }
            : {
                data: null,
                error: { code: "57014", message: "statement timeout" },
              },
        ),
      ),
    } as never);
    vi.spyOn(console, "error").mockReturnValueOnce();

    expect(await getDailyStep1ImageUrl(TODAY)).toBeNull();

    expect(Sentry.captureException).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message: "Reading the puzzle's picture failed: statement timeout",
      }),
    );
  });

  it("does not report a day without a puzzle", async () => {
    vi.mocked(Sentry.captureException).mockClear();
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi
        .fn()
        .mockReturnValue(
          makeChain({ data: null, error: { code: "PGRST116", message: "0" } }),
        ),
    } as never);

    expect(await getDailyChallengeSSR(TODAY)).toBeNull();

    expect(Sentry.captureException).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// initializeGame (start-up without an SSR challenge)
// ---------------------------------------------------------------------------

describe("initializeGame", () => {
  it("fails instead of answering 'no puzzle' when the database fails", async () => {
    vi.mocked(createClient).mockResolvedValue({
      auth: {
        getUser: vi
          .fn()
          .mockResolvedValue({ data: { user: null }, error: null }),
      },
    } as never);
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockReturnValue(
        makeChain({
          data: null,
          error: { message: "name resolution failed" },
        }),
      ),
    } as never);
    vi.spyOn(console, "error").mockReturnValue(undefined);

    await expect(initializeGame()).rejects.toThrow(
      "Failed to fetch daily challenge",
    );
  });
});

// ---------------------------------------------------------------------------
// getPlayerDailySession
// ---------------------------------------------------------------------------

describe("getPlayerDailySession", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("throws ZodError for invalid challengeId UUID", async () => {
    await expect(getPlayerDailySession("not-a-uuid")).rejects.toThrow(ZodError);
  });

  it("returns null for unauthenticated user", async () => {
    vi.mocked(createClient).mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      },
    } as never);

    const result = await getPlayerDailySession(VALID_CHALLENGE_ID);

    expect(result).toBeNull();
  });

  it("counts each call against the user and skips the lookup once the limit is exceeded", async () => {
    const from = vi.fn();
    vi.mocked(createClient).mockResolvedValue({
      auth: {
        getUser: vi
          .fn()
          .mockResolvedValue({ data: { user: { id: "user-1" } } }),
      },
      from,
    } as never);
    vi.mocked(checkRateLimit).mockRejectedValueOnce(
      new Error("Rate limit exceeded for getPlayerDailySession"),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {
      /* no-op */
    });

    const result = await getPlayerDailySession(VALID_CHALLENGE_ID);

    expect(checkRateLimit).toHaveBeenCalledWith(
      "getPlayerDailySession",
      "user-1",
    );
    expect(from).not.toHaveBeenCalled();
    expect(result).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("getPlayerDailySession"),
      expect.objectContaining({
        message: expect.stringContaining("Rate limit exceeded"),
      }),
    );
    warn.mockRestore();
  });

  it("returns null when startGame throws an error (graceful fallback)", async () => {
    vi.spyOn(console, "warn").mockReturnValue(undefined);
    vi.mocked(createClient).mockRejectedValue(
      new Error("Supabase unavailable"),
    );

    const result = await getPlayerDailySession(VALID_CHALLENGE_ID);

    expect(result).toBeNull();
    expect(Sentry.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Supabase unavailable" }),
    );
  });
});

// ---------------------------------------------------------------------------
// initializeAndGuess / initializeAndSkip – input validation
// ---------------------------------------------------------------------------

describe("initializeAndGuess – Zod validation", () => {
  it("throws ZodError for invalid challengeId", async () => {
    await expect(
      initializeAndGuess("not-uuid", VALID_PERFUME_ID),
    ).rejects.toThrow(ZodError);
  });

  it("throws ZodError for invalid perfumeId", async () => {
    await expect(
      initializeAndGuess(VALID_CHALLENGE_ID, "not-uuid"),
    ).rejects.toThrow(ZodError);
  });
});

describe("initializeAndSkip – Zod validation", () => {
  it("throws ZodError for invalid challengeId", async () => {
    await expect(initializeAndSkip("not-uuid")).rejects.toThrow(ZodError);
  });
});
