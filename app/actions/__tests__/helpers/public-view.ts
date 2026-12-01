import { type Mock, vi } from "vitest";

/**
 * Builds the mock chain for the daily_challenges_public view queries used by
 * getDailyChallenge()/getDailyChallengeSSR()/startGame(): select().eq().limit().single(),
 * and select().eq().maybeSingle() for the availability check before a new session.
 */
export const createPublicViewChain = (
  data: Record<string, unknown> | null,
  error: unknown = null,
): Record<"eq" | "limit" | "maybeSingle" | "select" | "single", Mock> => ({
  eq: vi.fn().mockReturnThis(),
  limit: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn().mockResolvedValue({ data, error }),
  select: vi.fn().mockReturnThis(),
  single: vi.fn().mockResolvedValue({ data, error }),
});

/**
 * Server actions read daily_challenges_public through the service-role client
 * (createAdminClient), because the view is security_invoker and anon/authenticated
 * have no SELECT on the underlying daily_challenges table. This helper layers a
 * "daily_challenges_public" branch onto an existing admin client mock without
 * disturbing the rest of its table handling.
 */
export const withPublicView = <T extends { from: (table: string) => unknown }>(
  admin: T,
  view: unknown,
): T => ({
  ...admin,
  from: vi.fn((table: string) =>
    table === "daily_challenges_public" ? view : admin.from(table),
  ),
});
