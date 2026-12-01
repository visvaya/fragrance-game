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
import { createClient, createAdminClient } from "@/lib/supabase/server";

import { createMockChallenge, createMockPerfume } from "../../../vitest.setup";
import { getDailyChallenge } from "../game-actions";
import { createPublicViewChain, withPublicView } from "./helpers/public-view";

describe("getDailyChallenge", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("success cases", () => {
    it("returns daily challenge with level-1 revealed clues", async () => {
      const mockChallenge = createMockChallenge();
      const mockPerfume = createMockPerfume();

      const mockSupabaseClient = {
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
                base_notes: mockPerfume.notes_base,
                brands: { name: mockPerfume.brand },
                concentrations: { name: mockPerfume.concentration },
                gender: mockPerfume.gender,
                is_linear: false,
                middle_notes: mockPerfume.notes_heart,
                name: mockPerfume.name,
                perfumers: [mockPerfume.perfumer],
                release_year: mockPerfume.year,
                top_notes: mockPerfume.notes_top,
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

      vi.mocked(createClient).mockResolvedValue(mockSupabaseClient as never);
      vi.mocked(createAdminClient).mockReturnValue(mockAdminClient as never);

      const result = await getDailyChallenge();

      expect(result).not.toBeNull();
      expect(result).not.toHaveProperty("clues");
      expect(result?.revealed).toHaveProperty("brand");
      expect(result?.revealed).toHaveProperty("perfumer");
      expect(result?.revealed).toHaveProperty("year");
      expect(result?.revealed).toHaveProperty("notes");
      expect(result?.revealed.brandRevealed).toBe(false);
    });

    it("handles perfumes with multiple perfumers", async () => {
      const mockChallenge = createMockChallenge();

      const mockSupabaseClient = {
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
                base_notes: ["Musk"],
                brands: { name: "Hermès" },
                concentrations: { name: "Eau de Toilette" },
                gender: "Unisex",
                is_linear: false,
                middle_notes: ["Rose"],
                name: "Test Perfume",
                perfumers: ["Jean-Claude Ellena", "Jacques Cavallier"],
                release_year: 2000,
                top_notes: ["Bergamot"],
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

      vi.mocked(createClient).mockResolvedValue(mockSupabaseClient as never);
      vi.mocked(createAdminClient).mockReturnValue(mockAdminClient as never);

      const result = await getDailyChallenge();

      expect(result?.revealed.perfumerCount).toBe(2);
      expect(JSON.stringify(result)).not.toMatch(/Ellena|Cavallier/);
    });

    it("uses today's date for challenge lookup", async () => {
      const mockChallenge = createMockChallenge();
      const todayDate = new Date().toISOString().split("T")[0];

      const mockSupabaseClient = {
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
                perfumers: ["Test"],
                release_year: 2000,
                top_notes: [],
                xsolve_score: 100,
              },
              error: null,
            });
          }

          return chain;
        }),
      };

      const publicViewChain = createPublicViewChain({
        challenge_date: todayDate,
        grace_deadline_at_utc: mockChallenge.grace_deadline_at_utc,
        id: mockChallenge.id,
        mode: mockChallenge.mode,
        snapshot_metadata: mockChallenge.snapshot_metadata,
      });
      const mockAdminClient = withPublicView(
        mockAdminClientBase,
        publicViewChain,
      );

      vi.mocked(createClient).mockResolvedValue(mockSupabaseClient as never);
      vi.mocked(createAdminClient).mockReturnValue(mockAdminClient as never);

      await getDailyChallenge();

      // getDailyChallenge() now reads daily_challenges_public through the
      // service-role client (createAdminClient), not the user-scoped client.
      expect(publicViewChain.eq).toHaveBeenCalledWith(
        "challenge_date",
        todayDate,
      );
    });
  });

  describe("error cases", () => {
    it("returns null when no challenge exists for today", async () => {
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

      const result = await getDailyChallenge();

      expect(result).toBeNull();
    });

    it("throws error when database query fails", async () => {
      vi.spyOn(console, "error").mockReturnValue(undefined);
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
          code: "DB_ERROR",
          message: "Database connection failed",
        }),
      );

      vi.mocked(createClient).mockResolvedValue(mockSupabaseClient as never);
      vi.mocked(createAdminClient).mockReturnValue(mockAdminClient as never);

      await expect(getDailyChallenge()).rejects.toThrow(
        "Failed to fetch daily challenge",
      );
    });

    it("throws error when perfume is missing xsolve_score", async () => {
      const mockChallenge = createMockChallenge();

      const mockSupabaseClient = {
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
                name: "Invalid Perfume",
                perfumers: [],
                release_year: 2000,
                top_notes: [],
                xsolve_score: null, // Missing!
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

      vi.mocked(createClient).mockResolvedValue(mockSupabaseClient as never);
      vi.mocked(createAdminClient).mockReturnValue(mockAdminClient as never);

      await expect(getDailyChallenge()).rejects.toThrow("has no xsolve_score");
    });

    it("throws error when perfume not found", async () => {
      const mockChallenge = createMockChallenge();

      const mockSupabaseClient = {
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
              data: null,
              error: { message: "Not found" },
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

      vi.mocked(createClient).mockResolvedValue(mockSupabaseClient as never);
      vi.mocked(createAdminClient).mockReturnValue(mockAdminClient as never);

      await expect(getDailyChallenge()).rejects.toThrow(
        "Perfume not found for challenge",
      );
    });
  });

  describe("data integrity", () => {
    it("provides fallback values for optional fields", async () => {
      const mockChallenge = createMockChallenge();

      const mockSupabaseClient = {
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
                base_notes: null,
                brands: null,
                concentrations: null,
                gender: null,
                is_linear: null,
                middle_notes: null,
                name: "Minimal Perfume",
                perfumers: null,
                release_year: null,
                top_notes: null,
                xsolve_score: 50,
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

      vi.mocked(createClient).mockResolvedValue(mockSupabaseClient as never);
      vi.mocked(createAdminClient).mockReturnValue(mockAdminClient as never);

      const result = await getDailyChallenge();

      expect(result?.revealed.answerHas).toEqual({
        brand: false,
        gender: false,
        notes: false,
        perfumer: false,
        year: false,
      });
      expect(result?.revealed.perfumerCount).toBe(0);
    });
  });
});
