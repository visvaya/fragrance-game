import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SessionCard, type Session } from "../session-card";

const { mockToast } = vi.hoisted(() => ({
  mockToast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/lib/toast", () => ({ toast: mockToast }));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    key === "code"
      ? "en"
      : values
        ? `${key} ${Object.values(values).join(" ")}`
        : key,
}));

const FIREFOX_ON_LINUX =
  "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0";

const session: Session = {
  device_info: { user_agent: FIREFOX_ON_LINUX },
  id: "3f0e4f7a-8f4b-4f7e-9d43-6c2f5f1a2b3c",
  ip_address: "203.0.113.7",
  last_active_at: "2026-11-16T08:00:00.000Z",
};

const revokeButton = () => screen.getByRole("button");

describe("SessionCard device", () => {
  it("names the browser and system from the user agent the callback stores", () => {
    render(
      <SessionCard isCurrent={false} onRevoke={vi.fn()} session={session} />,
    );

    expect(screen.getByText("browserOnOs Firefox Linux")).toBeInTheDocument();
  });

  it("labels a server-created session as an unknown device", () => {
    render(
      <SessionCard
        isCurrent={false}
        onRevoke={vi.fn()}
        session={{ ...session, device_info: { user_agent: "node" } }}
      />,
    );

    expect(screen.getByText("unknownDevice")).toBeInTheDocument();
    expect(screen.queryByText("currentDevice")).not.toBeInTheDocument();
  });
});

describe("SessionCard revoke", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows an error and re-enables the button when the action reports a failure", async () => {
    const onRevoke = vi
      .fn()
      .mockResolvedValue({ error: "rpc failed", success: false });
    render(
      <SessionCard isCurrent={false} onRevoke={onRevoke} session={session} />,
    );

    await userEvent.click(revokeButton());

    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith("revokeError"),
    );
    expect(revokeButton()).toBeEnabled();
  });

  it("shows an error and re-enables the button when the action throws", async () => {
    const onRevoke = vi
      .fn()
      .mockRejectedValue(new Error("Rate limit exceeded"));
    render(
      <SessionCard isCurrent={false} onRevoke={onRevoke} session={session} />,
    );

    await userEvent.click(revokeButton());

    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith("revokeError"),
    );
    expect(revokeButton()).toBeEnabled();
  });

  it("shows no error when the action succeeds", async () => {
    const onRevoke = vi.fn().mockResolvedValue({ success: true });
    render(
      <SessionCard isCurrent={false} onRevoke={onRevoke} session={session} />,
    );

    await userEvent.click(revokeButton());

    await waitFor(() => expect(onRevoke).toHaveBeenCalledWith(session.id));
    expect(mockToast.error).not.toHaveBeenCalled();
  });
});
