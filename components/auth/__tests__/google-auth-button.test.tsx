import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GoogleAuthButton } from "../google-auth-button";

const { mockSignInWithOAuth } = vi.hoisted(() => ({
  mockSignInWithOAuth: vi.fn(),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signInWithOAuth: mockSignInWithOAuth } }),
}));
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

const redirectTo = () => {
  const [credentials] = mockSignInWithOAuth.mock.calls[0] as [
    { options: { redirectTo: string } },
  ];
  return credentials.options.redirectTo;
};

describe("GoogleAuthButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns to the callback, which opens the home page, by default", async () => {
    render(<GoogleAuthButton />);

    await userEvent.click(screen.getByRole("button"));

    expect(redirectTo()).toBe(
      `${globalThis.location.origin}/api/auth/callback`,
    );
  });

  it("asks the callback to open the given same-site path, encoded", async () => {
    render(<GoogleAuthButton nextPath="/?account=delete" />);

    await userEvent.click(screen.getByRole("button"));

    expect(redirectTo()).toBe(
      `${globalThis.location.origin}/api/auth/callback?next=%2F%3Faccount%3Ddelete`,
    );
  });
});
