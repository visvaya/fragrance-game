// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getRequestUser } from "@/lib/supabase/request-user";
import { createAdminClient } from "@/lib/supabase/server";

import { hasUnfinishedSession } from "../unfinished-session";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/request-user", () => ({ getRequestUser: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createAdminClient: vi.fn() }));

const CHALLENGE_ID = "550e8400-e29b-41d4-a716-446655440000";
const PLAYER = { id: "player-1" };

/** A request whose player has `row` (or no row) as the session of the puzzle. */
function requestWith(
  row: { attempts_count: number; status: string } | null,
  user: { id: string } | null,
) {
  const filters: [string, string][] = [];
  const query = {
    eq: (column: string, value: string) => {
      filters.push([column, value]);
      return query;
    },
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
    select: () => query,
  };
  vi.mocked(getRequestUser).mockResolvedValue({
    error: null,
    user,
  } as unknown as Awaited<ReturnType<typeof getRequestUser>>);
  vi.mocked(createAdminClient).mockReturnValue({
    from: () => query,
  } as unknown as ReturnType<typeof createAdminClient>);
  return filters;
}

describe("hasUnfinishedSession", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is true for the player's active session with a move", async () => {
    const filters = requestWith(
      { attempts_count: 2, status: "active" },
      PLAYER,
    );

    await expect(hasUnfinishedSession(CHALLENGE_ID)).resolves.toBe(true);
    expect(filters).toEqual([
      ["player_id", "player-1"],
      ["challenge_id", CHALLENGE_ID],
    ]);
  });

  it.each([
    ["a finished game", { attempts_count: 3, status: "won" }],
    ["an untouched game", { attempts_count: 0, status: "active" }],
    ["no session", null],
  ])("is false for %s", async (_label, row) => {
    requestWith(row, PLAYER);

    await expect(hasUnfinishedSession(CHALLENGE_ID)).resolves.toBe(false);
  });

  it("is false for a visitor without a sign-in", async () => {
    requestWith({ attempts_count: 2, status: "active" }, null);

    await expect(hasUnfinishedSession(CHALLENGE_ID)).resolves.toBe(false);
  });
});
