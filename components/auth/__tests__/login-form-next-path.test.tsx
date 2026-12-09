import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LoginForm } from "../login-form";

const { mockSignInWithOAuth } = vi.hoisted(() => ({
  mockSignInWithOAuth: vi.fn(),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signInWithOAuth: mockSignInWithOAuth } }),
}));
vi.mock("@/lib/public-env", () => ({
  publicEnv: { NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined },
}));
vi.mock("@/i18n/routing", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("next-intl", () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));

const googleRedirect = async () => {
  await userEvent.click(
    screen.getByRole("button", { name: "Auth.common.continueWithGoogle" }),
  );
  const [credentials] = mockSignInWithOAuth.mock.calls[0] as [
    { options: { redirectTo: string } },
  ];
  return credentials.options.redirectTo;
};

describe("LoginForm Google sign-in", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns to the page given as nextPath", async () => {
    render(<LoginForm nextPath="/?account=delete" />);

    expect(await googleRedirect()).toBe(
      `${globalThis.location.origin}/api/auth/callback?next=%2F%3Faccount%3Ddelete`,
    );
  });

  it("returns to the home page without a nextPath", async () => {
    render(<LoginForm />);

    expect(await googleRedirect()).toBe(
      `${globalThis.location.origin}/api/auth/callback`,
    );
  });
});
