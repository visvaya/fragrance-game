import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthErrorWatcher } from "../auth-error-watcher";

const { mockSearch, mockToast } = vi.hoisted(() => ({
  mockSearch: { value: new URLSearchParams() },
  mockToast: { error: vi.fn() },
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => mockSearch.value,
}));
vi.mock("next-intl", () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));
vi.mock("@/lib/toast", () => ({ toast: mockToast }));

beforeEach(() => {
  vi.clearAllMocks();
  mockSearch.value = new URLSearchParams();
});

describe("AuthErrorWatcher", () => {
  it("translates the code of an error in the query", async () => {
    mockSearch.value = new URLSearchParams(
      "error=access_denied&error_code=otp_expired&error_description=Email%20link%20is%20invalid%20or%20has%20expired",
    );
    render(<AuthErrorWatcher />);

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        "Auth.errorWatcher.authError",
        { description: "Auth.errors.otp_expired" },
      );
    });
  });

  it("falls back to the generic message for an unknown or missing code", async () => {
    mockSearch.value = new URLSearchParams(
      "error=server_error&error_description=Something%20odd",
    );
    render(<AuthErrorWatcher />);

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        "Auth.errorWatcher.authError",
        { description: "Auth.errors.unknown" },
      );
    });
  });

  it("explains a link that the callback could not exchange", async () => {
    mockSearch.value = new URLSearchParams("error=AuthCodeError");
    render(<AuthErrorWatcher />);

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        "Auth.errorWatcher.authError",
        { description: "Auth.errorWatcher.linkNotExchanged" },
      );
    });
  });

  // The callback found no code, so the query says AuthCodeError; the hash keeps the real reason.
  it("prefers the reason in the hash over a failed exchange in the query", async () => {
    mockSearch.value = new URLSearchParams("error=AuthCodeError");
    globalThis.history.replaceState(
      null,
      "",
      "/pl?error=AuthCodeError#error=access_denied&error_code=otp_expired",
    );
    render(<AuthErrorWatcher />);

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        "Auth.errorWatcher.authError",
        { description: "Auth.errors.otp_expired" },
      );
    });
    expect(mockToast.error).toHaveBeenCalledTimes(1);
  });

  // Next hands out new search params after the URL changes, which runs the effect again.
  it("shows the message once and removes the error from the address", async () => {
    globalThis.history.replaceState(
      null,
      "",
      "/pl/auth/login?error=AuthCodeError&next=/pl#error=access_denied&error_code=otp_expired",
    );
    mockSearch.value = new URLSearchParams(globalThis.location.search);
    const { rerender } = render(<AuthErrorWatcher />);
    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledTimes(1);
    });

    expect(globalThis.location.search).toBe("?next=%2Fpl");
    expect(globalThis.location.hash).toBe("");
    mockSearch.value = new URLSearchParams(globalThis.location.search);
    rerender(<AuthErrorWatcher />);
    expect(mockToast.error).toHaveBeenCalledTimes(1);
  });

  it("shows an OAuth error from the hash and clears the hash", async () => {
    globalThis.history.replaceState(
      null,
      "",
      "/pl#error=access_denied&error_code=otp_expired&error_description=Sign+in+cancelled",
    );
    render(<AuthErrorWatcher />);

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        "Auth.errorWatcher.authError",
        { description: "Auth.errors.otp_expired" },
      );
    });
    expect(globalThis.location.hash).toBe("");
  });

  it("stays silent without an error", () => {
    render(<AuthErrorWatcher />);
    expect(mockToast.error).not.toHaveBeenCalled();
  });
});
