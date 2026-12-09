import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Captcha } from "../captcha";

vi.mock("@/lib/public-env", () => ({
  publicEnv: { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "site-key" },
}));
vi.mock("@/components/game/contexts", () => ({
  useUIPreferences: () => ({ uiPreferences: { theme: "light" } }),
}));
vi.mock("next-intl", () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));
// Turnstile itself is replaced by buttons that fire its callbacks.
vi.mock("@marsidev/react-turnstile", () => ({
  Turnstile: ({
    onError,
    onWidgetLoad,
    options,
  }: {
    onError?: (code: string) => void;
    onWidgetLoad?: () => void;
    options?: { size?: string };
  }) => (
    <>
      <p>size {options?.size}</p>
      <button onClick={() => onWidgetLoad?.()} type="button">
        widget-loaded
      </button>
      <button onClick={() => onError?.("600010")} type="button">
        widget-error
      </button>
    </>
  ),
}));

describe("Captcha", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the placeholder under the widget, which covers it once painted", async () => {
    const onWidgetLoad = vi.fn();
    render(<Captcha onVerify={vi.fn()} onWidgetLoad={onWidgetLoad} />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Auth.register.captchaLoading",
    );

    // Turnstile reports the widget as created before its frame has painted, so the
    // placeholder stays in place; only assistive technology stops reading it.
    await userEvent.click(
      screen.getByRole("button", { name: "widget-loaded" }),
    );

    expect(screen.queryByRole("status")).toBeNull();
    expect(
      screen.getByText("Auth.register.captchaLoading"),
    ).toBeInTheDocument();
    expect(onWidgetLoad).toHaveBeenCalledOnce();
  });

  it.each([
    [true, "normal"],
    [false, "compact"],
  ])(
    "picks the widget size by the screen width (wide enough: %s)",
    (wide, size) => {
      const matchMedia = vi
        .spyOn(globalThis, "matchMedia")
        .mockReturnValue({ matches: wide } as MediaQueryList);

      render(<Captcha onVerify={vi.fn()} />);

      expect(screen.getByText(`size ${size}`)).toBeInTheDocument();
      expect(matchMedia).toHaveBeenCalledWith("(min-width: 22.5rem)");
    },
  );

  it("shows no placeholder for the invisible widget", () => {
    render(<Captcha appearance="interaction-only" onVerify={vi.fn()} />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("reports the kind of failure read from Cloudflare's code", async () => {
    const onFail = vi.fn();
    render(<Captcha onFail={onFail} onVerify={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: "widget-error" }));

    expect(onFail).toHaveBeenCalledWith("challenge");
  });
});
