import { describe, expect, it, vi, beforeEach } from "vitest";

// Mock dependencies
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  unstable_cache: vi.fn().mockImplementation((function_: unknown) => function_),
}));

vi.mock("@/lib/supabase/server", () => ({
  createAdminClient: vi.fn().mockReturnValue({}),
  createClient: vi.fn().mockResolvedValue({}),
}));

vi.mock("@/lib/auth/guest-ticket-cookie", () => ({
  ensureGuestTicket: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/redis", () => ({
  checkRateLimit: vi.fn().mockResolvedValue(true),
}));

vi.mock("@/lib/analytics-server", () => ({
  identifyUser: vi.fn(),
  trackEvent: vi.fn(),
}));

// Import after mocks
import { MASK_CHAR } from "@/lib/constants";
import { createClient, createAdminClient } from "@/lib/supabase/server";

import { createMockChallenge, createMockPerfume } from "../../../vitest.setup";
import { initializeGame, startGame, submitGuess } from "../game-actions";
import { played } from "./helpers/played";
import { createPublicViewChain, withPublicView } from "./helpers/public-view";

/**
 * The player's client only authenticates: every data read goes through the service role
 * (scoped by owner), so a call to `from` is a regression and throws.
 */
function authOnlyClient(userId: string) {
  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: userId } },
        error: null,
      }),
    },
    from: vi.fn(() => {
      throw new Error("the player's client must not read the data API");
    }),
  };
}

// Helper to create admin client mock with complete method chains
function createAdminClientMock(config: {
  dailyChallenges?: Record<string, unknown>;
  perfumeAssets?: Record<string, unknown> | null;
  perfumers?: Record<string, unknown>[];
  perfumes?: Record<string, unknown> | null;
}) {
  return {
    from: vi.fn((table: string) => {
      const chain: Record<string, unknown> = {
        eq: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        order: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi
          .fn()
          .mockResolvedValue({ data: null, error: { message: "Not found" } }),
      };

      switch (table) {
        case "daily_challenges": {
          chain["single"] = vi.fn().mockResolvedValue({
            data: config.dailyChallenges ?? null,
            error: config.dailyChallenges ? null : { message: "Not found" },
          });
          chain["maybeSingle"] = vi.fn().mockResolvedValue({
            data: config.dailyChallenges ?? null,
            error: null,
          });

          break;
        }
        case "perfumes": {
          chain["single"] = vi.fn().mockResolvedValue({
            data: config.perfumes ?? null,
            error: config.perfumes ? null : { message: "Not found" },
          });

          break;
        }
        case "perfume_assets": {
          chain["single"] = vi.fn().mockResolvedValue({
            data: config.perfumeAssets ?? null,
            error: config.perfumeAssets ? null : { message: "Not found" },
          });
          chain["maybeSingle"] = vi.fn().mockResolvedValue({
            data: config.perfumeAssets ?? null,
            error: null,
          });

          break;
        }
        case "perfumers": {
          chain["maybeSingle"] = vi.fn().mockResolvedValue({
            data: config.perfumers?.[0] ?? null,
            error: null,
          });

          break;
        }
        // No default
      }

      return chain;
    }),
  };
}

/**
 * Routes the game_sessions queries and the finish_game_session call of an admin client
 * mock to dedicated chains: server actions read and write game state only with the
 * service role. A session chain resolves `.single()` to `reads.read` (default:
 * `session`) until it is written to, then to `session`; `.maybeSingle()` (the lookup by
 * player and challenge) resolves to `reads.lookup` (default: no row). Finishing a game
 * resolves to `session`.
 */
function withGameWrites<T extends { from: (table: string) => unknown }>(
  admin: T,
  session: { data: unknown; error: unknown },
  reads: {
    lookup?: { data: unknown; error: unknown };
    read?: { data: unknown; error: unknown };
  } = {},
) {
  const makeSessionChain = () => {
    let written = false;
    const markWritten = () => {
      written = true;
      return chain;
    };
    const chain: Record<string, ReturnType<typeof vi.fn>> = {
      eq: vi.fn().mockReturnThis(),
      insert: vi.fn(markWritten),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi
        .fn()
        .mockResolvedValue(reads.lookup ?? { data: null, error: null }),
      select: vi.fn().mockReturnThis(),
      single: vi.fn(async () =>
        written ? session : await Promise.resolve(reads.read ?? session),
      ),
      update: vi.fn(markWritten),
    };
    return chain;
  };
  return {
    ...admin,
    from: vi.fn((table: string) => {
      if (table === "game_sessions") return makeSessionChain();
      return admin.from(table);
    }),
    rpc: vi.fn(() => ({ single: vi.fn().mockResolvedValue(session) })),
  };
}

/** Image keys of all six steps of a perfume. */
const STEP_ASSETS = {
  image_key_step_1: "step1.jpg",
  image_key_step_2: "step2.jpg",
  image_key_step_3: "step3.jpg",
  image_key_step_4: "step4.jpg",
  image_key_step_5: "step5.jpg",
  image_key_step_6: "step6.jpg",
};

describe("game-actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ==================== startGame Tests ====================

  describe("startGame", () => {
    const mockChallengeId = "550e8400-e29b-41d4-a716-446655440000";
    const mockUserId = "user-test-456";

    describe("new session creation", () => {
      it.each([
        [
          "the first step's image",
          STEP_ASSETS,
          expect.stringContaining("step1.jpg"),
        ],
        ["the local placeholder without assets", undefined, "/placeholder.svg"],
      ])(
        "creates new game session for authenticated user with %s",
        async (_label, perfumeAssets, imageUrl) => {
          const mockNonce = "test-nonce-123";

          // Mock admin client for getImageUrlForStep
          const mockAdminClient = createAdminClientMock({
            dailyChallenges: {
              challenge_date: "2026-02-12",
              grace_deadline_at_utc: "2026-02-13T00:00:00Z",
              mode: "daily",
              perfume_id: "f47ac10b-58cc-4372-a567-0e02b2c3d479",
            },
            ...(perfumeAssets === undefined ? {} : { perfumeAssets }),
            perfumes: createMockPerfume(),
          });

          vi.mocked(createClient).mockResolvedValue(
            authOnlyClient(mockUserId) as never,
          );

          vi.mocked(createAdminClient).mockReturnValue(
            withGameWrites(
              withPublicView(
                mockAdminClient,
                createPublicViewChain({
                  challenge_date: "2026-02-12",
                  grace_deadline_at_utc: "2026-02-13T00:00:00Z",
                  mode: "daily",
                }),
              ),
              {
                data: {
                  attempts_count: 0,
                  id: "123e4567-e89b-12d3-a456-426614174000",
                  last_nonce: mockNonce,
                  player_id: mockUserId,
                  status: "active",
                },
                error: null,
              },
            ) as never,
          );

          const result = await startGame(mockChallengeId);

          expect(result).toHaveProperty("sessionId");
          expect(result).toHaveProperty("nonce");
          expect(result.guesses).toEqual([]);
          expect(result.imageUrl).toEqual(imageUrl);
        },
      );

      it("throws error when user not authenticated", async () => {
        vi.spyOn(console, "error").mockReturnValue(undefined);
        const mockSupabaseClient = {
          auth: {
            getUser: vi.fn().mockResolvedValue({
              data: { user: null },
              error: { message: "Not authenticated" },
            }),
          },
        };

        vi.mocked(createClient).mockResolvedValue(mockSupabaseClient as never);

        await expect(startGame(mockChallengeId)).rejects.toThrow(
          "Unauthorized",
        );
      });

      it("throws error when session creation fails", async () => {
        vi.spyOn(console, "error").mockReturnValue(undefined);
        vi.mocked(createClient).mockResolvedValue(
          authOnlyClient(mockUserId) as never,
        );
        vi.mocked(createAdminClient).mockReturnValue(
          withGameWrites(
            createAdminClientMock({
              dailyChallenges: {
                challenge_date: "2026-02-12",
                grace_deadline_at_utc: "2026-02-13T00:00:00Z",
                mode: "daily",
              },
            }),
            { data: null, error: { message: "Insert failed" } },
          ) as never,
        );

        await expect(startGame(mockChallengeId)).rejects.toThrow(
          "Failed to create session",
        );
      });
    });

    describe("existing session resume", () => {
      it("resumes existing active session", async () => {
        const existingSessionData = {
          attempts_count: 2,
          challenge_id: mockChallengeId,
          guesses: [
            {
              feedback: {
                brandMatch: false,
                notesMatch: 0.2,
                perfumerMatch: "none" as const,
                yearDirection: "higher" as const,
                yearMatch: "wrong" as const,
              },
              isCorrect: false,
              perfumeId: "f47ac10b-58cc-4372-a567-0e02b2c3d479",
              timestamp: "2026-02-12T10:00:00Z",
            },
          ],
          id: "123e4567-e89b-12d3-a456-426614174000",
          last_nonce: "existing-nonce-456",
          player_id: mockUserId,
          status: "active",
        };

        const mockAdminClient = {
          from: vi.fn((table: string) => {
            const chain: Record<string, unknown> = {
              eq: vi.fn().mockReturnThis(),
              in: vi.fn().mockReturnThis(),
              limit: vi.fn().mockReturnThis(),
              maybeSingle: vi
                .fn()
                .mockResolvedValue({ data: null, error: null }),
              order: vi.fn().mockReturnThis(),
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: null,
                error: { message: "Not found" },
              }),
            };

            switch (table) {
              case "perfumes": {
                chain["single"] = vi.fn().mockResolvedValue({
                  data: createMockPerfume(),
                  error: null,
                });
                // For enriching guesses: .in(...).limit(n)
                chain["in"] = vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue({
                    data: [
                      {
                        brands: { name: "Test Brand" },
                        concentrations: { name: "EDP" },
                        gender: "Unisex",
                        id: "f47ac10b-58cc-4372-a567-0e02b2c3d479",
                        name: "Test Perfume",
                        release_year: 2020,
                      },
                    ],
                    error: null,
                  }),
                });

                break;
              }
              case "daily_challenges": {
                chain["single"] = vi.fn().mockResolvedValue({
                  data: {
                    challenge_date: "2026-02-12",
                    perfume_id: "answer-perfume",
                  },
                  error: null,
                });

                break;
              }
              case "perfume_assets": {
                chain["single"] = vi.fn().mockResolvedValue({
                  data: STEP_ASSETS,
                  error: null,
                });

                break;
              }
              // No default
            }

            return chain;
          }),
        };

        vi.mocked(createClient).mockResolvedValue(
          authOnlyClient(mockUserId) as never,
        );

        vi.mocked(createAdminClient).mockReturnValue(
          withGameWrites(
            mockAdminClient,
            { data: existingSessionData, error: null },
            { lookup: { data: existingSessionData, error: null } },
          ) as never,
        );

        const result = await startGame(mockChallengeId);

        expect(result.sessionId).toBe("123e4567-e89b-12d3-a456-426614174000");
        expect(result.nonce).toBe("existing-nonce-456");
        // Clues are revealed for the resumed attempt 3 (attempts_count + 1)
        expect(result.revealed.brandRevealed).toBe(true);
        expect(result.revealed.yearRevealed).toBe(false);
        expect(result.guesses).toBeDefined();
      });

      it("reveals answer for won session", async () => {
        const wonSessionData = {
          attempts_count: 3,
          challenge_id: mockChallengeId,
          guesses: [],
          id: "123e4567-e89b-12d3-a456-426614174000",
          last_nonce: "won-nonce",
          player_id: mockUserId,
          status: "won",
        };

        const mockAdminClient = {
          from: vi.fn((table: string) => {
            const chain: Record<string, unknown> = {
              eq: vi.fn().mockReturnThis(),
              in: vi.fn().mockReturnThis(),
              limit: vi.fn().mockReturnThis(),
              maybeSingle: vi
                .fn()
                .mockResolvedValue({ data: null, error: null }),
              order: vi.fn().mockReturnThis(),
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: null,
                error: { message: "Not found" },
              }),
            };

            switch (table) {
              case "daily_challenges": {
                chain["single"] = vi.fn().mockResolvedValue({
                  data: {
                    grace_deadline_at_utc: "2026-02-13T00:00:00Z",
                    perfume_id: "answer-f47ac10b-58cc-4372-a567-0e02b2c3d479",
                  },
                  error: null,
                });

                break;
              }
              case "perfumes": {
                // First call for answer in startGame
                chain["single"] = vi.fn().mockResolvedValueOnce({
                  data: {
                    concentrations: { name: "Parfum" },
                    name: "Answer Perfume",
                    xsolve_score: 0.6,
                  },
                  error: null,
                });

                break;
              }
              case "perfume_assets": {
                chain["single"] = vi.fn().mockResolvedValue({
                  data: STEP_ASSETS,
                  error: null,
                });

                break;
              }
              // No default
            }

            return chain;
          }),
        };

        vi.mocked(createClient).mockResolvedValue(
          authOnlyClient(mockUserId) as never,
        );

        vi.mocked(createAdminClient).mockReturnValue(
          withGameWrites(
            mockAdminClient,
            { data: wonSessionData, error: null },
            { lookup: { data: wonSessionData, error: null } },
          ) as never,
        );

        const result = await startGame(mockChallengeId);

        expect(result.answerName).toBe("Answer Perfume");
        expect(result.answerConcentration).toBe("Parfum");
        expect(result.answerDifficulty).toBe(5);
      });
    });
  });

  // ==================== initializeGame Tests ====================

  describe("initializeGame", () => {
    it("returns challenge and session for authenticated user", async () => {
      const todayDate = new Date().toISOString().split("T")[0];
      const mockChallenge = createMockChallenge({ challenge_date: todayDate });

      // Mock getDailyChallenge (user client is only used for auth here)
      const mockSupabaseClientForChallenge = {
        auth: {
          getUser: vi
            .fn()
            .mockResolvedValue({ data: { user: null }, error: null }),
        },
      };

      const mockAdminClientBase = {
        from: vi.fn((table: string) => {
          const chain = {
            eq: vi.fn().mockReturnThis(),
            in: vi.fn().mockReturnThis(),
            limit: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn(),
            select: vi.fn().mockReturnThis(),
            single: vi.fn(),
          };

          switch (table) {
            case "daily_challenges": {
              chain.single.mockResolvedValue({
                data: { perfume_id: "f47ac10b-58cc-4372-a567-0e02b2c3d479" },
                error: null,
              });
              chain.maybeSingle.mockResolvedValue({
                data: {
                  challenge_date: "2026-02-12",
                  grace_deadline_at_utc: "2026-02-13T00:00:00Z",
                  mode: "daily",
                },
                error: null,
              });

              break;
            }
            case "perfumes": {
              chain.single.mockResolvedValue({
                data: {
                  base_notes: ["Musk"],
                  brands: { name: "Test Brand" },
                  concentrations: { name: "EDP" },
                  gender: "Unisex",
                  is_linear: false,
                  middle_notes: ["Rose"],
                  name: "Test Perfume",
                  perfumers: ["Test Perfumer"],
                  release_year: 2020,
                  top_notes: ["Bergamot"],
                  xsolve_score: 100,
                },
                error: null,
              });

              break;
            }
            case "perfume_assets": {
              chain.single.mockResolvedValue({
                data: {
                  image_key_step_1: "step1.jpg",
                  image_key_step_2: "step2.jpg",
                  image_key_step_3: "step3.jpg",
                  image_key_step_4: "step4.jpg",
                  image_key_step_5: "step5.jpg",
                  image_key_step_6: "step6.jpg",
                },
                error: null,
              });

              break;
            }
            // No default
          }

          return chain;
        }),
      };

      const mockAdminClient = withPublicView(
        mockAdminClientBase,
        createPublicViewChain({
          challenge_date: mockChallenge.challenge_date,
          grace_deadline_at_utc: mockChallenge.grace_deadline_at_utc,
          id: mockChallenge.id,
          mode: mockChallenge.mode,
          snapshot_metadata: mockChallenge.snapshot_metadata,
        }),
      );

      // First call for getDailyChallenge, second for startGame, third for getImageUrlForStep
      vi.mocked(createClient)
        .mockResolvedValueOnce(mockSupabaseClientForChallenge as never)
        .mockResolvedValueOnce(authOnlyClient("user-123") as never)
        .mockResolvedValueOnce(authOnlyClient("user-123") as never);

      vi.mocked(createAdminClient).mockReturnValue(
        withGameWrites(mockAdminClient, {
          data: {
            attempts_count: 0,
            challenge_id: mockChallenge.id,
            id: "123e4567-e89b-12d3-a456-426614174000",
            last_nonce: "nonce-123",
            player_id: "user-123",
            status: "active",
          },
          error: null,
        }) as never,
      );

      const result = await played(initializeGame());

      expect(result.challenge).not.toBeNull();
      expect(result.session).not.toBeNull();
      expect(result.challenge?.id).toBe(mockChallenge.id);
      expect(result.session?.sessionId).toBeDefined();
    });

    it("returns challenge only for unauthenticated user", async () => {
      vi.spyOn(console, "error").mockReturnValue(undefined);
      vi.spyOn(console, "warn").mockReturnValue(undefined);
      const mockChallenge = createMockChallenge();

      const mockSupabaseClientForChallenge = {
        auth: {
          getUser: vi
            .fn()
            .mockResolvedValue({ data: { user: null }, error: null }),
        },
      };

      const mockAdminClientBase = {
        from: vi.fn((table: string) => {
          const chain = {
            eq: vi.fn().mockReturnThis(),
            select: vi.fn().mockReturnThis(),
            single: vi.fn(),
          };

          if (table === "daily_challenges") {
            chain.single.mockResolvedValue({
              data: { perfume_id: "f47ac10b-58cc-4372-a567-0e02b2c3d479" },
              error: null,
            });
          } else if (table === "perfumes") {
            chain.single.mockResolvedValue({
              data: {
                base_notes: [],
                brands: { name: "Test" },
                concentrations: { name: "EDP" },
                gender: "Unisex",
                is_linear: false,
                middle_notes: [],
                name: "Test",
                perfumers: [],
                release_year: 2020,
                top_notes: [],
                xsolve_score: 100,
              },
              error: null,
            });
          }

          return chain;
        }),
      };

      const mockAdminClient = withPublicView(
        mockAdminClientBase,
        createPublicViewChain({
          challenge_date: mockChallenge.challenge_date,
          grace_deadline_at_utc: mockChallenge.grace_deadline_at_utc,
          id: mockChallenge.id,
          mode: mockChallenge.mode,
          snapshot_metadata: mockChallenge.snapshot_metadata,
        }),
      );

      const mockSupabaseClientForStart = {
        auth: {
          getUser: vi.fn().mockResolvedValue({
            data: { user: null },
            error: { message: "Unauthorized" },
          }),
        },
      };

      vi.mocked(createClient)
        .mockResolvedValueOnce(mockSupabaseClientForChallenge as never)
        .mockResolvedValueOnce(mockSupabaseClientForStart as never);

      vi.mocked(createAdminClient).mockReturnValue(mockAdminClient as never);

      const result = await played(initializeGame());

      expect(result.challenge).not.toBeNull();
      expect(result.session).toBeNull();
    });

    it("returns null when no challenge exists", async () => {
      vi.spyOn(console, "warn").mockReturnValue(undefined);
      const mockSupabaseClient = {
        auth: {
          getUser: vi
            .fn()
            .mockResolvedValue({ data: { user: null }, error: null }),
        },
      };
      const mockAdminClient = withPublicView(
        { from: vi.fn() },
        createPublicViewChain(null, {
          code: "PGRST116",
          message: "No rows found",
        }),
      );

      vi.mocked(createClient).mockResolvedValue(mockSupabaseClient as never);
      vi.mocked(createAdminClient).mockReturnValue(mockAdminClient as never);

      const result = await played(initializeGame());

      expect(result.challenge).toBeNull();
      expect(result.session).toBeNull();
    });
  });

  // ==================== submitGuess Tests ====================

  describe("submitGuess", () => {
    const mockSessionId = "123e4567-e89b-12d3-a456-426614174000";
    const mockPerfumeId = "f47ac10b-58cc-4372-a567-0e02b2c3d479";
    const mockClientNonce = "nonce-abc-123";
    const mockUserId = "user-test-789";

    describe("correct guess", () => {
      it("detects correct guess and marks game as won", async () => {
        const sessionData = {
          attempts_count: 2,
          challenge_id: "550e8400-e29b-41d4-a716-446655440000",
          guesses: [],
          id: mockSessionId,
          last_nonce: mockClientNonce,
          player_id: mockUserId,
          start_time: new Date().toISOString(),
          status: "active",
        };

        const mockAdminClient = {
          from: vi.fn((table: string) => {
            const chain: Record<string, unknown> = {
              eq: vi.fn().mockReturnThis(),
              in: vi.fn().mockReturnThis(),
              limit: vi.fn().mockReturnThis(),
              maybeSingle: vi
                .fn()
                .mockResolvedValue({ data: null, error: null }),
              order: vi.fn().mockReturnThis(),
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: null,
                error: { message: "Not found" },
              }),
            };

            switch (table) {
              case "daily_challenges": {
                chain["single"] = vi.fn().mockResolvedValue({
                  data: {
                    challenge_date: "2026-02-12",
                    grace_deadline_at_utc: "2026-02-13T00:00:00Z",
                    perfume_id: mockPerfumeId, // Same as guess!
                  },
                  error: null,
                });

                break;
              }
              case "perfumes": {
                // Guessed and answer perfume are the same (correct guess): both queries get this row
                chain["single"] = vi.fn().mockReturnValue({
                  data: {
                    base_notes: ["Musk"],
                    brand_id: "brand-123",
                    brands: { name: "Test Brand" },
                    concentrations: { name: "EDP" },
                    gender: "Unisex",
                    middle_notes: ["Rose"],
                    name: "Correct Perfume",
                    perfumers: ["Test Perfumer"],
                    release_year: 2020,
                    top_notes: ["Bergamot"],
                    xsolve_score: 100,
                  },
                  error: null,
                });

                break;
              }
              case "perfume_assets": {
                chain["single"] = vi.fn().mockResolvedValue({
                  data: STEP_ASSETS,
                  error: null,
                });

                break;
              }
              // No default
            }

            return chain;
          }),
        };

        vi.mocked(createClient).mockResolvedValue(
          authOnlyClient(mockUserId) as never,
        );

        vi.mocked(createAdminClient).mockReturnValue(
          withGameWrites(
            mockAdminClient,
            {
              data: { ...sessionData, attempts_count: 3, status: "won" },
              error: null,
            },
            { read: { data: sessionData, error: null } },
          ) as never,
        );

        const result = await played(
          submitGuess(mockSessionId, mockPerfumeId, mockClientNonce),
        );

        expect(result.result).toBe("correct");
        expect(result.gameStatus).toBe("won");
        expect(result.finalScore).toBeGreaterThan(0);
      });
    });

    describe("incorrect guess", () => {
      it("provides feedback for incorrect guess", async () => {
        const wrongPerfumeId = "f47ac10b-58cc-4372-a567-0e02b2c3d479";

        const sessionData = {
          attempts_count: 2,
          challenge_id: "550e8400-e29b-41d4-a716-446655440000",
          guesses: [],
          id: mockSessionId,
          last_nonce: mockClientNonce,
          player_id: mockUserId,
          start_time: new Date().toISOString(),
          status: "active",
        };

        // Move callCount outside to persist across multiple from("perfumes") calls
        let _perfumeCallCount = 0;

        const mockAdminClient = {
          from: vi.fn((table: string) => {
            const chain: Record<string, unknown> = {
              eq: vi.fn().mockReturnThis(),
              in: vi.fn().mockReturnThis(),
              limit: vi.fn().mockReturnThis(),
              maybeSingle: vi
                .fn()
                .mockResolvedValue({ data: null, error: null }),
              order: vi.fn().mockReturnThis(),
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: null,
                error: { message: "Not found" },
              }),
            };

            switch (table) {
              case "daily_challenges": {
                chain["single"] = vi.fn().mockResolvedValue({
                  data: {
                    challenge_date: "2026-02-12",
                    grace_deadline_at_utc: "2026-02-13T00:00:00Z",
                    perfume_id: "550e8400-e29b-41d4-a716-446655440000", // Correct answer, different from wrongPerfumeId
                  },
                  error: null,
                });

                break;
              }
              case "perfumes": {
                // Return different data for guessed vs answer perfume
                chain["single"] = vi.fn().mockImplementation(() => {
                  _perfumeCallCount++;
                  return _perfumeCallCount === 1
                    ? {
                        data: {
                          base_notes: ["Amber"],
                          brand_id: "brand-wrong",
                          brands: { name: "Other Brand" },
                          concentrations: { name: "EDT" },
                          gender: "Male",
                          middle_notes: ["Lavender"],
                          name: "Wrong Perfume",
                          perfumers: ["Other Perfumer"],
                          release_year: 2015,
                          top_notes: ["Lemon"],
                        },
                        error: null,
                      }
                    : {
                        data: {
                          base_notes: ["Musk"],
                          brand_id: "brand-correct",
                          concentrations: { name: "EDP" },
                          middle_notes: ["Rose"],
                          name: "Correct Perfume",
                          perfumers: ["Correct Perfumer"],
                          release_year: 2020,
                          top_notes: ["Bergamot"],
                        },
                        error: null,
                      };
                });

                break;
              }
              case "perfume_assets": {
                chain["single"] = vi.fn().mockResolvedValue({
                  data: STEP_ASSETS,
                  error: null,
                });

                break;
              }
              // No default
            }

            return chain;
          }),
        };

        vi.mocked(createClient).mockResolvedValue(
          authOnlyClient(mockUserId) as never,
        );

        vi.mocked(createAdminClient).mockReturnValue(
          withGameWrites(
            mockAdminClient,
            { data: { ...sessionData, attempts_count: 3 }, error: null },
            { read: { data: sessionData, error: null } },
          ) as never,
        );

        const result = await played(
          submitGuess(mockSessionId, wrongPerfumeId, mockClientNonce),
        );

        expect(result.result).toBe("incorrect");
        expect(result.gameStatus).toBe("active");
        expect(result.feedback.brandMatch).toBe(false);
        expect(result.feedback.yearDirection).toBe("higher"); // 2015 < 2020
        expect(result.feedback.perfumerMatch).toBe("none");
      });
    });

    describe("error cases", () => {
      it("throws error when user not authenticated", async () => {
        vi.spyOn(console, "error").mockReturnValue(undefined);
        const mockSupabaseClient = {
          auth: {
            getUser: vi.fn().mockResolvedValue({
              data: { user: null },
              error: { message: "Not authenticated" },
            }),
          },
        };

        vi.mocked(createClient).mockResolvedValue(mockSupabaseClient as never);

        await expect(
          submitGuess(mockSessionId, mockPerfumeId, mockClientNonce),
        ).rejects.toThrow("Unauthorized");
      });

      it("throws error when session not found", async () => {
        vi.mocked(createClient).mockResolvedValue(
          authOnlyClient(mockUserId) as never,
        );
        vi.mocked(createAdminClient).mockReturnValue(
          withGameWrites(createAdminClientMock({}), {
            data: null,
            error: { message: "Not found" },
          }) as never,
        );

        await expect(
          submitGuess(mockSessionId, mockPerfumeId, mockClientNonce),
        ).rejects.toThrow("Session not found");
      });

      it("throws conflict error when nonce mismatch (optimistic locking)", async () => {
        const wrongNonce = "wrong-nonce-456";

        const storedSession = {
          data: {
            attempts_count: 2,
            challenge_id: "550e8400-e29b-41d4-a716-446655440000",
            guesses: [],
            id: mockSessionId,
            last_nonce: "correct-nonce-789", // Different!
            player_id: mockUserId,
            start_time: new Date().toISOString(),
            status: "active",
          },
          error: null,
        };
        vi.mocked(createClient).mockResolvedValue(
          authOnlyClient(mockUserId) as never,
        );
        vi.mocked(createAdminClient).mockReturnValue(
          withGameWrites(createAdminClientMock({}), storedSession) as never,
        );

        await expect(
          submitGuess(mockSessionId, mockPerfumeId, wrongNonce),
        ).resolves.toEqual({ error: "conflict", ok: false });
      });

      it("returns inactive status when game already finished", async () => {
        const storedSession = {
          data: {
            attempts_count: 3,
            challenge_id: "550e8400-e29b-41d4-a716-446655440000",
            guesses: [],
            id: mockSessionId,
            last_nonce: mockClientNonce,
            player_id: mockUserId,
            start_time: new Date().toISOString(),
            status: "won", // Already won!
          },
          error: null,
        };
        vi.mocked(createClient).mockResolvedValue(
          authOnlyClient(mockUserId) as never,
        );
        vi.mocked(createAdminClient).mockReturnValue(
          withGameWrites(
            createAdminClientMock({
              dailyChallenges: {
                challenge_date: "2026-02-12",
                grace_deadline_at_utc: "2026-02-13T00:00:00Z",
                perfume_id: mockPerfumeId,
              },
              perfumeAssets: STEP_ASSETS,
              perfumes: createMockPerfume(),
            }),
            storedSession,
          ) as never,
        );

        const result = await played(
          submitGuess(mockSessionId, mockPerfumeId, mockClientNonce),
        );

        expect(result.gameStatus).toBe("won");
        expect(result.result).toBe("incorrect");
      });
    });
  });

  // ==================== Server-computed clues ====================

  describe("server-computed clues", () => {
    const SESSION_ID = "123e4567-e89b-12d3-a456-426614174000";
    const CHALLENGE_ID = "550e8400-e29b-41d4-a716-446655440000";
    const ANSWER_ID = "a47ac10b-58cc-4372-a567-0e02b2c3d479";
    const GUESS_ID = "f47ac10b-58cc-4372-a567-0e02b2c3d479";
    const TWIN_ID = "b47ac10b-58cc-4372-a567-0e02b2c3d479";
    const NONCE = "nonce-1";
    const USER_ID = "user-clues";

    const answerRow = {
      base_notes: ["Vanilla"],
      brand_id: "brand-chanel",
      brands: { name: "Chanel" },
      concentrations: { name: "EDP" },
      gender: "Feminine",
      id: ANSWER_ID,
      is_linear: false,
      middle_notes: ["Rose"],
      name: "Coco",
      perfumers: ["Jacques Polge"],
      release_year: 2001,
      top_notes: ["Bergamot"],
      xsolve_score: 0.5,
    };
    const guessedRow = {
      ...answerRow,
      brand_id: "brand-other",
      brands: { name: "Dior" },
      gender: "feminine",
      id: GUESS_ID,
      name: "J'adore",
      perfumers: ["Someone"],
      release_year: 2010,
    };

    /** The answer's perfume in another concentration. */
    const twinRow = {
      ...answerRow,
      concentrations: { name: "EDT" },
      id: TWIN_ID,
    };

    /** Awaitable chain: every builder method returns the chain, which resolves to `value`. */
    function thenable(value: unknown) {
      const p = Promise.resolve(value);
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq", "in", "limit", "order", "update"]) {
        chain[method] = vi.fn().mockReturnValue(chain);
      }
      chain["insert"] = vi.fn().mockResolvedValue({ data: null, error: null });
      chain["single"] = vi.fn().mockResolvedValue(value);
      chain["maybeSingle"] = chain["single"];
      // eslint-disable-next-line unicorn/no-thenable -- necessary for Supabase chain mocking
      chain["then"] = p.then.bind(p);
      return chain;
    }

    const historyOk = { data: [guessedRow], error: null };

    /** Update of the session chain, shared so a test can see that nothing was written. */
    const sessionUpdate = vi.fn();

    /** Admin double: `session` is the stored row every read of game_sessions finds. */
    function mockAdmin(
      session: Record<string, unknown>,
      historyResult: unknown = historyOk,
    ) {
      const from = vi.fn((table: string) => {
        switch (table) {
          case "daily_challenges": {
            return thenable({
              data: {
                grace_deadline_at_utc: "2999-01-01T00:00:00Z",
                perfume_id: ANSWER_ID,
              },
              error: null,
            });
          }
          case "daily_challenges_public": {
            return thenable({
              data: { grace_deadline_at_utc: "2999-01-01T00:00:00Z" },
              error: null,
            });
          }
          case "perfume_assets": {
            return thenable({
              data: {
                image_key_step_1: "s1.jpg",
                image_key_step_6: "s6.jpg",
              },
              error: null,
            });
          }
          case "perfumes": {
            // Awaited list (.in) returns the guessed perfume; .single() is keyed by id.
            const chain = thenable(historyResult);
            const eq = vi.fn((_column: string, id: string) => {
              chain["single"] = vi.fn().mockResolvedValue({
                data:
                  { [GUESS_ID]: guessedRow, [TWIN_ID]: twinRow }[id] ??
                  answerRow,
                error: null,
              });
              return chain;
            });
            chain["eq"] = eq;
            return chain;
          }
          case "game_sessions": {
            // Reads find the stored row; writes echo it, as the service role returns it.
            const chain = thenable({ data: session, error: null });
            chain["update"] = sessionUpdate.mockImplementation(
              (values: Record<string, unknown>) => {
                chain["single"] = vi.fn().mockResolvedValue({
                  data: { ...session, ...values },
                  error: null,
                });
                return chain;
              },
            );
            return chain;
          }
          default: {
            return thenable({ data: null, error: null });
          }
        }
      });
      // Finishing a game echoes the stored row with the result's status.
      const rpc = vi.fn(
        (_name: string, args: { p_result: { status: string } }) =>
          thenable({
            data: { ...session, status: args.p_result.status },
            error: null,
          }),
      );
      vi.mocked(createAdminClient).mockReturnValue({ from, rpc } as never);
      return from;
    }

    const baseSession = {
      attempts_count: 0,
      challenge_id: CHALLENGE_ID,
      guesses: [],
      id: SESSION_ID,
      last_nonce: NONCE,
      player_id: USER_ID,
      start_time: new Date().toISOString(),
      status: "active",
    };

    it("startGame takes the level from attempts_count for a resumed session", async () => {
      mockAdmin({ ...baseSession, attempts_count: 2 });
      vi.mocked(createClient).mockResolvedValue(
        authOnlyClient(USER_ID) as never,
      );

      const result = await startGame(CHALLENGE_ID);

      expect(result.revealed.year).toBe(`20${MASK_CHAR.repeat(2)}`);
      expect(result.revealed.gender).toBeNull();
    });

    it("submitGuess on attempt 1 returns level-2 clues without the gender or a match", async () => {
      mockAdmin(baseSession);
      vi.mocked(createClient).mockResolvedValue(
        authOnlyClient(USER_ID) as never,
      );

      const result = await played(submitGuess(SESSION_ID, GUESS_ID, NONCE));

      expect(result.feedback).not.toHaveProperty("genderMatch");
      expect(result.revealed.year).toBe(`2${MASK_CHAR.repeat(3)}`);
      expect(result.revealed.brand).not.toBe("Chanel");
      expect(result.revealed.gender).toBeNull();
    });

    it("submitGuess keeps the gender hidden before the fourth attempt, even when the guess shares it", async () => {
      // The guessed perfume has the answer's gender; that must not reveal it early.
      mockAdmin({ ...baseSession, attempts_count: 1 });
      vi.mocked(createClient).mockResolvedValue(
        authOnlyClient(USER_ID) as never,
      );

      const result = await played(submitGuess(SESSION_ID, GUESS_ID, NONCE));

      expect(result.revealed.gender).toBeNull();
    });

    it("submitGuess on attempt 3 returns the gender for the fourth attempt", async () => {
      mockAdmin({ ...baseSession, attempts_count: 2 });
      vi.mocked(createClient).mockResolvedValue(
        authOnlyClient(USER_ID) as never,
      );

      const result = await played(submitGuess(SESSION_ID, GUESS_ID, NONCE));

      expect(result.revealed.gender).toBe("Feminine");
    });

    it("submitGuess fails before saving when the guess history cannot be read", async () => {
      mockAdmin(
        {
          ...baseSession,
          attempts_count: 1,
          guesses: [{ isCorrect: false, perfumeId: GUESS_ID, timestamp: "t" }],
        },
        { data: null, error: { message: "connection reset" } },
      );
      vi.mocked(createClient).mockResolvedValue(
        authOnlyClient(USER_ID) as never,
      );

      await expect(submitGuess(SESSION_ID, GUESS_ID, NONCE)).rejects.toThrow(
        "Guess history unavailable",
      );
      expect(sessionUpdate).not.toHaveBeenCalled();
    });

    it("submitGuess on a finished session returns fully revealed clues", async () => {
      mockAdmin({ ...baseSession, attempts_count: 2, status: "lost" });
      vi.mocked(createClient).mockResolvedValue(
        authOnlyClient(USER_ID) as never,
      );

      const result = await played(submitGuess(SESSION_ID, GUESS_ID, NONCE));

      expect(result.gameStatus).toBe("lost");
      expect(result.revealed).toMatchObject({
        brand: "Chanel",
        gender: "Feminine",
        perfumer: "Jacques Polge",
        year: "2001",
      });
    });

    it("a guess of the answer in another concentration wins and keeps its own id", async () => {
      mockAdmin(baseSession);
      vi.mocked(createClient).mockResolvedValue(
        authOnlyClient(USER_ID) as never,
      );

      const result = await played(submitGuess(SESSION_ID, TWIN_ID, NONCE));

      expect(result).toMatchObject({
        answerConcentration: "EDP",
        gameStatus: "won",
        result: "correct",
        sameScentHit: true,
      });
      expect(result.finalScore).toBeGreaterThan(0);
      const { rpc } = createAdminClient() as unknown as {
        rpc: ReturnType<typeof vi.fn>;
      };
      expect(rpc).toHaveBeenCalledWith(
        "finish_game_session",
        expect.objectContaining({
          p_guesses: [
            expect.objectContaining({
              isCorrect: true,
              perfumeId: TWIN_ID,
              sameScentHit: true,
            }),
          ],
          p_result: expect.objectContaining({ status: "won" }),
        }),
      );
    });

    it("a correct guess returns fully revealed clues", async () => {
      mockAdmin(baseSession);
      vi.mocked(createClient).mockResolvedValue(
        authOnlyClient(USER_ID) as never,
      );

      const result = await played(submitGuess(SESSION_ID, ANSWER_ID, NONCE));

      expect(result.result).toBe("correct");
      expect(result.sameScentHit).toBe(false);
      expect(result.revealed).toMatchObject({
        brand: "Chanel",
        notes: {
          base: ["Vanilla"],
          heart: ["Rose"],
          kind: "pyramid",
          top: ["Bergamot"],
        },
        perfumer: "Jacques Polge",
        year: "2001",
      });
    });
  });
});
