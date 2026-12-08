import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAdminClient, createClient } from "@/lib/supabase/server";

import { GET } from "../route";

vi.mock("@/lib/supabase/server", () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));

const ORIGIN = "https://game.example";
const USER_ID = "user-1";

const exchangeCodeForSession = vi.fn();
const query = {
  eq: vi.fn(),
  gte: vi.fn(),
  ilike: vi.fn(),
  update: vi.fn(),
};

async function callback(search: string, headers: Record<string, string> = {}) {
  return GET(new Request(`${ORIGIN}/api/auth/callback${search}`, { headers }));
}

describe("GET /api/auth/callback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const step of Object.values(query)) step.mockReturnValue(query);
    exchangeCodeForSession.mockResolvedValue({
      data: { session: { user: { id: USER_ID } } },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { exchangeCodeForSession },
    } as never);
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockReturnValue(query),
    } as never);
  });

  it("signs in with the code and opens the requested page", async () => {
    const response = await callback("?code=abc&next=/pl");

    expect(exchangeCodeForSession).toHaveBeenCalledWith("abc");
    expect(response.headers.get("location")).toBe(`${ORIGIN}/pl`);
  });

  it("does not redirect to another site", async () => {
    const response = await callback("?code=abc&next=//evil.example");

    expect(response.headers.get("location")).toBe(`${ORIGIN}/`);
  });

  it("stores the browser and the first forwarded address on the player's own new session", async () => {
    await callback("?code=abc", {
      "user-agent": "Firefox",
      "x-forwarded-for": "203.0.113.7, 10.0.0.1",
    });

    expect(query.update).toHaveBeenCalledWith({
      device_info: { user_agent: "Firefox" },
      ip_address: "203.0.113.7",
    });
    expect(query.eq).toHaveBeenCalledWith("user_id", USER_ID);
    expect(query.ilike).toHaveBeenCalledWith(
      "device_info->>user_agent",
      "%node%",
    );
  });

  it("falls back to x-real-ip, as the rate limits do, when there is no forwarded address", async () => {
    await callback("?code=abc", { "x-real-ip": "203.0.113.8" });

    expect(query.update).toHaveBeenCalledWith({
      device_info: { user_agent: "unknown" },
      ip_address: "203.0.113.8",
    });
  });

  // An expired or used e-mail link arrives with the provider's code instead of a sign-in code.
  it("passes the provider's error code on to the login page", async () => {
    const response = await callback(
      "?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid",
    );

    expect(exchangeCodeForSession).not.toHaveBeenCalled();
    expect(response.headers.get("location")).toBe(
      `${ORIGIN}/auth/login?error=access_denied&error_code=otp_expired`,
    );
  });

  // The login page shows a message only when the query has an error.
  it("names an error when the provider sent only its code", async () => {
    const response = await callback("?error_code=otp_expired");

    expect(response.headers.get("location")).toBe(
      `${ORIGIN}/auth/login?error=auth_error&error_code=otp_expired`,
    );
  });

  it.each([
    ["the request carries neither a code nor an error", ""],
    ["the provider's error has no message of its own", "?error=access_denied"],
    ["the code is refused", "?code=expired"],
  ])("opens the login page with an error when %s", async (_case, search) => {
    exchangeCodeForSession.mockResolvedValue({
      data: { session: null },
      error: new Error("invalid code"),
    });

    const response = await callback(search);

    expect(response.headers.get("location")).toBe(
      `${ORIGIN}/auth/login?error=AuthCodeError`,
    );
    expect(query.update).not.toHaveBeenCalled();
  });
});
