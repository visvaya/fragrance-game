import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  unstable_cache: vi.fn().mockImplementation(<T>(function_: T) => function_),
}));
vi.mock("@/lib/supabase/server", () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock("@/lib/auth/guest-ticket-cookie", () => ({
  ensureGuestTicket: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/redis", () => ({
  checkRateLimit: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/analytics-server", () => ({
  identifyUser: vi.fn().mockResolvedValue(undefined),
  trackEvent: vi.fn().mockResolvedValue(undefined),
}));

import { skipAttempt } from "@/app/actions/game-actions";
import { played } from "./helpers/played";
import { MASK_CHAR } from "@/lib/constants";
import { checkRateLimit } from "@/lib/redis";
import { createAdminClient, createClient } from "@/lib/supabase/server";

const SESSION_ID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const NONCE = "12345";
const USER_ID = "u1b2c3d4-e5f6-7890-abcd-ef1234567892";

function makeSession(attemptsCount = 2) {
  return {
    attempts_count: attemptsCount,
    challenge_id: "c1b2c3d4-e5f6-7890-abcd-ef1234567891",
    guesses: [],
    id: SESSION_ID,
    last_nonce: NONCE,
    player_id: USER_ID,
    start_time: new Date().toISOString(),
    status: "active",
  };
}

/** The player's client only authenticates; the data API is read with the service role. */
function makeClientMock() {
  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: USER_ID } },
        error: null,
      }),
    },
    from: vi.fn(() => {
      throw new Error("the player's client must not read the data API");
    }),
  };
}

const ANSWER_ROW = {
  base_notes: ["Vanilla"],
  brands: { name: "Chanel" },
  gender: "Feminine",
  is_linear: false,
  middle_notes: ["Rose"],
  name: "Coco",
  perfumers: ["Jacques Polge"],
  release_year: 2001,
  top_notes: ["Bergamot"],
  xsolve_score: 0.5,
};

const SESSION_ROW = {
  attempts_count: 1,
  id: SESSION_ID,
  last_nonce: "67890",
  status: "active",
};

/** Row the admin double returns from `.single()`: the move's session, then the updated row. */
function adminRow(
  table: string,
  session: ReturnType<typeof makeSession>,
  updated: boolean,
) {
  if (table === "perfumes") return ANSWER_ROW;
  if (table === "game_sessions") return updated ? SESSION_ROW : session;
  return {
    grace_deadline_at_utc: new Date(Date.now() + 86_400_000).toISOString(),
    perfume_id: "p1",
  };
}

function makeAdminMock(session: ReturnType<typeof makeSession>) {
  return {
    from: vi.fn((table: string) => {
      let updated = false;
      const chain = {
        eq: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        insert: vi.fn().mockResolvedValue({ error: null }),
        limit: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn(
          async () =>
            await Promise.resolve({
              data: adminRow(table, session, updated),
              error: null,
            }),
        ),
        update: vi.fn(() => {
          updated = true;
          return chain;
        }),
      };
      return chain;
    }),
    rpc: vi.fn(() => ({
      single: vi.fn().mockResolvedValue({ data: SESSION_ROW, error: null }),
    })),
  };
}

describe("skipAttempt", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns active status when attempts remain", async () => {
    vi.mocked(createClient).mockResolvedValue(makeClientMock() as any);
    vi.mocked(createAdminClient).mockReturnValue(
      makeAdminMock(makeSession(2)) as any,
    );

    const result = await played(skipAttempt(SESSION_ID, NONCE));

    expect(result.gameStatus).toBe("active");
    expect(result.newNonce).toBeDefined();
    expect(result.newNonce).not.toBe(NONCE);
  });

  it("returns level-2 clues after skipping attempt 1", async () => {
    vi.mocked(createClient).mockResolvedValue(makeClientMock() as any);
    vi.mocked(createAdminClient).mockReturnValue(
      makeAdminMock(makeSession(0)) as any,
    );

    const result = await played(skipAttempt(SESSION_ID, NONCE));

    expect(result.revealed.year).toBe(`2${MASK_CHAR.repeat(3)}`);
    expect(result.revealed.brand).not.toBe("Chanel");
  });

  it("returns fully revealed clues after the final skip", async () => {
    vi.mocked(createClient).mockResolvedValue(makeClientMock() as any);
    vi.mocked(createAdminClient).mockReturnValue(
      makeAdminMock(makeSession(5)) as any,
    );

    const result = await played(skipAttempt(SESSION_ID, NONCE));

    expect(result.revealed).toMatchObject({
      brand: "Chanel",
      perfumer: "Jacques Polge",
      year: "2001",
    });
  });

  it("returns lost when last attempt is skipped (attempts_count = 5)", async () => {
    vi.mocked(createClient).mockResolvedValue(makeClientMock() as any);
    vi.mocked(createAdminClient).mockReturnValue(
      makeAdminMock(makeSession(5)) as any,
    );

    const result = await played(skipAttempt(SESSION_ID, NONCE));

    expect(result.gameStatus).toBe("lost");
  });

  it("fails before saving when the guess history cannot be read", async () => {
    const session = {
      ...makeSession(1),
      guesses: [
        { isCorrect: false, perfumeId: "g1", timestamp: "t" },
      ] as never[],
    };
    vi.mocked(createClient).mockResolvedValue(makeClientMock() as any);

    const admin = makeAdminMock(session);
    const adminUpdate = vi.fn().mockReturnThis();
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn((table: string) => {
        const chain = { ...admin.from(table), update: adminUpdate };
        // The history read is the only query that filters with in(); fail it.
        return {
          ...chain,
          in: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue({
              data: null,
              error: { message: "connection reset" },
            }),
          }),
        };
      }),
    } as any);

    await expect(skipAttempt(SESSION_ID, NONCE)).rejects.toThrow(
      "Guess history unavailable",
    );
    expect(adminUpdate).not.toHaveBeenCalled();
  });

  it("throws on nonce mismatch", async () => {
    const session = { ...makeSession(), last_nonce: "DIFFERENT" };

    vi.mocked(createClient).mockResolvedValue(makeClientMock() as any);
    vi.mocked(createAdminClient).mockReturnValue(makeAdminMock(session) as any);

    await expect(skipAttempt(SESSION_ID, "WRONG")).resolves.toEqual({
      error: "conflict",
      ok: false,
    });
  });

  it("returns an exceeded rate limit as a value", async () => {
    vi.mocked(createClient).mockResolvedValue(makeClientMock() as any);
    vi.mocked(checkRateLimit).mockRejectedValueOnce(
      new Error("Rate limit exceeded for skipAttempt. Please try again later."),
    );

    await expect(skipAttempt(SESSION_ID, NONCE)).resolves.toEqual({
      error: "rate_limited",
      ok: false,
    });
  });

  it("throws on invalid session ID", async () => {
    await expect(skipAttempt("not-a-uuid", NONCE)).rejects.toThrow(
      "Invalid session ID",
    );
  });
});
