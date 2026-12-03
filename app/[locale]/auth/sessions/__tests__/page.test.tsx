import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { getSessions, revokeSession } from "@/app/actions/auth-actions";
import { SessionCard } from "@/components/auth/session-card";

import SessionsPage from "../page";

vi.mock("@/app/actions/auth-actions", () => ({
  getSessions: vi.fn().mockResolvedValue([
    { id: "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11", is_current: true },
    { id: "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a22", is_current: false },
  ]),
  revokeSession: vi.fn(),
}));

vi.mock("@/components/auth/session-card", () => ({
  SessionCard: vi.fn(() => null),
}));

vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn().mockResolvedValue((key: string) => key),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
}));

vi.mock("@/lib/supabase/request-user", () => ({
  getRequestUser: vi.fn().mockResolvedValue({ user: { id: "user-123" } }),
}));

describe("SessionsPage", () => {
  it("revokes a session with the shared action, which also ends the auth session", async () => {
    render(await SessionsPage());

    expect(vi.mocked(SessionCard).mock.lastCall?.[0].onRevoke).toBe(
      revokeSession,
    );
  });

  it("marks the current session from getSessions so it cannot be revoked", async () => {
    render(await SessionsPage());

    expect(getSessions).toHaveBeenCalled();
    expect(
      vi.mocked(SessionCard).mock.calls.map(([props]) => props.isCurrent),
    ).toEqual([true, false]);
  });
});
