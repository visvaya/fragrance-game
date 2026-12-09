import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { reloadAfterSignOut, SignedOutNotice } from "../signed-out-notice";

const { mockToast } = vi.hoisted(() => ({
  mockToast: { success: vi.fn() },
}));

vi.mock("@/lib/toast", () => ({ toast: mockToast }));
vi.mock("next-intl", () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("signed-out notice", () => {
  it("says the player is signed out once, on the page loaded after signing out", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });

    reloadAfterSignOut({ error: null });
    expect(reload).toHaveBeenCalledOnce();

    render(<SignedOutNotice />);
    await waitFor(() => {
      expect(mockToast.success).toHaveBeenCalledWith("Header.signedOut");
    });

    render(<SignedOutNotice />);
    expect(mockToast.success).toHaveBeenCalledOnce();
  });

  it("says the account is deleted after an account deletion", async () => {
    vi.stubGlobal("location", { reload: vi.fn() });

    reloadAfterSignOut({ error: null }, "accountDeleted");

    render(<SignedOutNotice />);
    await waitFor(() => {
      expect(mockToast.success).toHaveBeenCalledWith("Header.accountDeleted");
    });
  });

  it("says nothing after a sign-out that failed, which keeps the session", () => {
    vi.stubGlobal("location", { reload: vi.fn() });
    reloadAfterSignOut({ error: new Error("network") });
    render(<SignedOutNotice />);
    expect(mockToast.success).not.toHaveBeenCalled();
  });

  it("says nothing on an ordinary page load", () => {
    render(<SignedOutNotice />);
    expect(mockToast.success).not.toHaveBeenCalled();
  });
});
