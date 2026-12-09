import { revalidatePath } from "next/cache";

import * as Sentry from "@sentry/nextjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { deleteAnalyticsPerson } from "@/lib/analytics-server";
import { checkRateLimit } from "@/lib/redis";
import { createAdminClient, createClient } from "@/lib/supabase/server";

import { deleteAccount } from "../account-actions";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/redis", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/analytics-server", () => ({ deleteAnalyticsPerson: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));

const mockDeleteUser = vi.fn();
const mockGetUserById = vi.fn();

type Setup = {
  amr?: unknown;
  user?: { id: string; is_anonymous?: boolean } | null;
};

/** The player's client authenticates; the service-role client deletes the account. */
function setUp({
  amr = [{ method: "password", timestamp: Date.now() / 1000 - 30 }],
  user = { id: "user-1", is_anonymous: false },
}: Setup = {}) {
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getClaims: vi.fn().mockResolvedValue({ data: { claims: { amr } } }),
      getUser: vi.fn().mockResolvedValue({ data: { user }, error: null }),
    },
  } as never);
  vi.mocked(createAdminClient).mockReturnValue({
    auth: {
      admin: { deleteUser: mockDeleteUser, getUserById: mockGetUserById },
    },
  } as never);
}

describe("deleteAccount", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDeleteUser.mockResolvedValue({ error: null });
    mockGetUserById.mockResolvedValue({
      data: { user: { id: "user-1" } },
      error: null,
    });
    vi.mocked(checkRateLimit).mockResolvedValue(undefined);
  });

  it("deletes the signed-in player's account, then their analytics person", async () => {
    setUp();

    expect(await deleteAccount("delete")).toEqual({ ok: true });

    expect(mockDeleteUser).toHaveBeenCalledExactlyOnceWith("user-1");
    expect(checkRateLimit).toHaveBeenCalledWith("deleteAccount", "user-1");
    expect(deleteAnalyticsPerson).toHaveBeenCalledExactlyOnceWith("user-1");
    expect(revalidatePath).toHaveBeenCalledWith("/");
  });

  it.each(["delete", "  DELETE ", "usuń", "Usuń", "usun\u0301"])(
    "accepts %j as the confirmation",
    async (word) => {
      setUp();
      expect(await deleteAccount(word)).toEqual({ ok: true });
    },
  );

  it.each([
    ["another word", "remove"],
    ["an empty value", ""],
    ["a non-string", 42],
    ["nothing", undefined],
  ])(
    "refuses %s as the confirmation, before touching the account",
    async (_, word) => {
      setUp();

      expect(await deleteAccount(word)).toEqual({
        error: "confirmation",
        ok: false,
      });
      expect(mockDeleteUser).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["no user", null],
    ["a guest", { id: "guest-1", is_anonymous: true }],
  ])("refuses %s", async (_, user) => {
    setUp({ user });

    expect(await deleteAccount("delete")).toEqual({
      error: "unauthenticated",
      ok: false,
    });
    expect(mockDeleteUser).not.toHaveBeenCalled();
  });

  it("asks to sign in again when the last sign-in is stale", async () => {
    setUp({
      amr: [{ method: "password", timestamp: Date.now() / 1000 - 3600 }],
    });

    expect(await deleteAccount("delete")).toEqual({
      error: "reauth",
      ok: false,
    });
    expect(mockDeleteUser).not.toHaveBeenCalled();
    expect(deleteAnalyticsPerson).not.toHaveBeenCalled();
  });

  it("does not delete when the rate limit is exceeded", async () => {
    setUp();
    vi.mocked(checkRateLimit).mockRejectedValue(new Error("Rate limit"));

    await expect(deleteAccount("delete")).rejects.toThrow("Rate limit");
    expect(mockDeleteUser).not.toHaveBeenCalled();
  });

  it("finishes the deletion when the account is gone although the delete call failed", async () => {
    setUp();
    mockDeleteUser.mockResolvedValue({
      error: { message: "timeout", status: 504 },
    });
    mockGetUserById.mockResolvedValue({
      data: { user: null },
      error: { code: "user_not_found", message: "User not found", status: 404 },
    });

    expect(await deleteAccount("delete")).toEqual({ ok: true });

    expect(mockGetUserById).toHaveBeenCalledExactlyOnceWith("user-1");
    expect(deleteAnalyticsPerson).toHaveBeenCalledExactlyOnceWith("user-1");
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it("reports a failed deletion to Sentry without user data and keeps the analytics person", async () => {
    setUp();
    mockDeleteUser.mockResolvedValue({
      error: { message: "db down", status: 500 },
    });

    expect(await deleteAccount("delete")).toEqual({
      error: "failed",
      ok: false,
    });

    expect(Sentry.captureException).toHaveBeenCalledOnce();
    expect(
      JSON.stringify(vi.mocked(Sentry.captureException).mock.calls),
    ).not.toContain("user-1");
    expect(deleteAnalyticsPerson).not.toHaveBeenCalled();
  });
});
