import { describe, it, expect, vi, beforeEach } from "vitest";

import { startGame, submitGuess } from "@/app/actions/game-actions";
import { played } from "@/app/actions/__tests__/helpers/played";

// --- Mocks ---

const { mockSupabase } = vi.hoisted(() => {
  const m = {
    _lastTable: "",
    auth: {
      getUser: vi.fn(),
    },
    eq: vi.fn(() => m),
    from: vi.fn((table) => {
      m._lastTable = table as string;
      return m;
    }),
    in: vi.fn(() => m),
    insert: vi.fn(() => m),
    limit: vi.fn(() => m),
    maybeSingle: vi.fn(),
    order: vi.fn(() => m),
    // finish_game_session returns the session row, so it is answered like a session read.
    rpc: vi.fn(() => {
      m._lastTable = "game_sessions";
      return m;
    }),
    select: vi.fn(() => m),
    single: vi.fn(),
    update: vi.fn(() => m),
  };
  return { mockSupabase: m };
});

vi.mock("@/lib/supabase/server", () => ({
  createAdminClient: vi.fn(() => mockSupabase),
  createClient: vi.fn().mockResolvedValue(mockSupabase),
}));

vi.mock("@/lib/analytics-server", () => ({
  identifyUser: vi.fn(),
  trackEvent: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  unstable_cache: vi.fn().mockImplementation((function_: unknown) => function_),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn().mockResolvedValue({
    getAll: vi.fn(),
    set: vi.fn(),
  }),
}));

describe("Game Actions Integration (Mocked)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("startGame", () => {
    it("throws unauthorized if no user", async () => {
      vi.spyOn(console, "error").mockReturnValue(undefined);
      mockSupabase.auth.getUser.mockResolvedValue({
        data: { user: null },
        error: null,
      });

      let error;
      try {
        await startGame("550e8400-e29b-41d4-a716-446655440001");
      } catch (error_) {
        error = error_;
      }
      expect(error).toBeDefined();
      expect((error as any).message).toContain("Unauthorized");
    });

    it("starts new session if none exists", async () => {
      const mockUser = { id: "user-123" };
      mockSupabase.auth.getUser.mockResolvedValue({
        data: { user: mockUser },
        error: null,
      });

      // 1. Session check (none) and the challenge's day (an earlier day, so it can start)
      mockSupabase.maybeSingle.mockImplementation(() =>
        (mockSupabase as any)._lastTable === "daily_challenges"
          ? {
              data: {
                challenge_date: "2000-01-01",
                grace_deadline_at_utc: "2000-01-02T00:00:00Z",
                mode: "daily",
              },
              error: null,
            }
          : { data: null, error: null },
      );

      // 2. Insert session
      mockSupabase.insert.mockReturnValue(mockSupabase);

      // 3. Chain of single() calls:
      // - After insert to get session
      // - To get challenge
      mockSupabase.single.mockImplementation(() => {
        const table = (mockSupabase as any)._lastTable;
        if (table === "game_sessions") {
          return {
            data: {
              attempts_count: 0,
              challenge_id: "550e8400-e29b-41d4-a716-446655440001",
              guesses: [],
              id: "123e4567-e89b-12d3-a456-426614174002",
              last_nonce: "123",
              player_id: "user-123",
              start_time: "...",
              status: "active",
            },
            error: null,
          };
        }
        if (
          table === "daily_challenges_public" ||
          table === "daily_challenges"
        ) {
          return {
            data: {
              grace_deadline_at_utc: "2026-01-01T00:00:00Z",
              perfume_id: "f47a-58cc-4372-a567-0e02b2c3d470",
            },
            error: null,
          };
        }
        if (table === "perfume_assets") {
          return {
            data: { image_key_step_1: "test-bg.jpg" },
            error: null,
          };
        }
        if (table === "perfumes") {
          return {
            data: {
              base_notes: ["Vanilla"],
              brands: { name: "Test Brand" },
              gender: "Unisex",
              is_linear: false,
              middle_notes: ["Rose"],
              name: "Test Perfume",
              perfumers: ["Test Perfumer"],
              release_year: 2000,
              top_notes: ["Lemon"],
              xsolve_score: 50,
            },
            error: null,
          };
        }
        return { data: null, error: null };
      });

      const result = await startGame("550e8400-e29b-41d4-a716-446655440001");

      expect(result.sessionId).toBe("123e4567-e89b-12d3-a456-426614174002");
      expect(mockSupabase.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          challenge_id: "550e8400-e29b-41d4-a716-446655440001",
          player_id: "user-123",
        }),
      );
    });
  });

  describe("submitGuess", () => {
    it("handles correct guess", async () => {
      const mockUser = { id: "user-123" };
      const sessionId = "123e4567-e89b-12d3-a456-426614174001";
      const perfumeId = "f47ac10b-58cc-4372-a567-0e02b2c3d471";
      const nonce = "123";

      mockSupabase.auth.getUser.mockResolvedValue({
        data: { user: mockUser },
        error: null,
      });

      let callCount = 0;
      mockSupabase.single.mockImplementation(() => {
        const table = (mockSupabase as any)._lastTable;
        if (table === "game_sessions") {
          const status = callCount > 0 ? "won" : "active";
          callCount++;
          return {
            data: {
              attempts_count: 0,
              challenge_id: "550e8400-e29b-41d4-a716-446655440002",
              guesses: [],
              id: sessionId,
              last_nonce: nonce,
              player_id: "user-123",
              start_time: new Date().toISOString(),
              status: status,
            },
            error: null,
          };
        }
        if (table === "daily_challenges") {
          return {
            data: {
              grace_deadline_at_utc: "2026-01-01T00:00:00Z",
              perfume_id: perfumeId,
            },
            error: null,
          };
        }
        if (table === "perfumes") {
          return {
            data: {
              base_notes: [],
              brand_id: "b1",
              brands: { name: "Test Brand" },
              concentrations: { name: "EDP" },
              id: perfumeId,
              middle_notes: [],
              perfumers: [],
              release_year: 2020,
              top_notes: [],
            },
            error: null,
          };
        }
        if (table === "perfume_assets") {
          return {
            data: { image_key_step_1: "test.jpg" },
            error: null,
          };
        }
        return { data: null, error: null };
      });

      // For update
      mockSupabase.update.mockReturnValue(mockSupabase);

      const result = await played(submitGuess(sessionId, perfumeId, nonce));

      expect(result.result).toBe("correct");
      expect(result.gameStatus).toBe("won");
    });

    it("throws on nonce mismatch", async () => {
      mockSupabase.auth.getUser.mockResolvedValue({
        data: { user: { id: "user-123" } },
        error: null,
      });

      mockSupabase.single.mockResolvedValueOnce({
        data: {
          attempts_count: 0,
          challenge_id: "550e8400-e29b-41d4-a716-446655440002",
          guesses: [],
          id: "123e4567-e89b-12d3-a456-426614174003",
          last_nonce: "wrong-nonce",
          player_id: "user-123",
          start_time: "...",
          status: "active",
        },
        error: null,
      } as any);

      await expect(
        submitGuess(
          "123e4567-e89b-12d3-a456-426614174003",
          "f47ac10b-58cc-4372-a567-0e02b2c3d470",
          "123",
        ),
      ).resolves.toEqual({ error: "conflict", ok: false });
    });
  });
});
