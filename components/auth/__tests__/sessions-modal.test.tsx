import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getSessions, revokeSession } from "@/app/actions/auth-actions";

import { SessionsModal } from "../sessions-modal";

import type { User } from "@supabase/supabase-js";

const { mockSignOut, mockToast } = vi.hoisted(() => ({
  mockSignOut: vi.fn(),
  mockToast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/lib/toast", () => ({ toast: mockToast }));

vi.mock("@/app/actions/auth-actions", () => ({
  getSessions: vi.fn(),
  revokeAllSessions: vi.fn(),
  revokeSession: vi.fn(),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signOut: mockSignOut } }),
}));

vi.mock("@/components/ui/scroll-area", () => ({
  ScrollArea: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

// The panel has its own tests; here it shows its step, goes back, or moves on to confirming.
vi.mock("@/components/auth/delete-account-panel", () => ({
  DeleteAccountPanel: ({
    onBack,
    onStepChange,
    step,
  }: {
    onBack: () => void;
    onStepChange: (step: string) => void;
    step: string;
  }) => (
    <>
      <button onClick={onBack} type="button">
        panel {step}
      </button>
      <button onClick={() => onStepChange("confirm")} type="button">
        signed in
      </button>
    </>
  ),
}));

vi.mock("@/components/auth/use-device-label", () => ({
  useDeviceLabel: () => () => "device",
}));

// A stable translator: the modal lists `t` as an effect dependency.
const translate = (key: string) => (key === "code" ? "en" : key);

vi.mock("next-intl", () => ({
  useTranslations: () => translate,
}));

const row = (id: string, isCurrent: boolean) => ({
  created_at: null,
  device_info: null,
  id,
  ip_address: "203.0.113.7",
  is_current: isCurrent,
  last_active_at: null,
  revoked_at: null,
  user_id: "user-1",
});

const user = { id: "user-1", is_anonymous: false } as User;

describe("SessionsModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("offers revoke only for other devices, not for the current session", async () => {
    vi.mocked(getSessions).mockResolvedValue([
      row("current", true),
      row("phone", false),
    ]);
    render(<SessionsModal onClose={vi.fn()} open user={user} />);

    expect(await screen.findAllByText("revoke")).toHaveLength(1);
    expect(screen.getByText("currentDevice")).toBeInTheDocument();
  });

  it("does not sign out after revoking the only other device", async () => {
    vi.mocked(getSessions).mockResolvedValue([row("phone", false)]);
    vi.mocked(revokeSession).mockResolvedValue({ success: true });
    render(<SessionsModal onClose={vi.fn()} open user={user} />);

    await userEvent.click(await screen.findByText("revoke"));

    await waitFor(() => {
      expect(mockToast.success).toHaveBeenCalledWith("revokeSuccess");
    });
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  describe("account deletion", () => {
    it("offers it below the sessions, also when there are none", async () => {
      vi.mocked(getSessions).mockResolvedValue([row("phone", false)]);
      const { unmount } = render(
        <SessionsModal onClose={vi.fn()} open user={user} />,
      );
      expect(await screen.findByText("openButton")).toBeInTheDocument();
      unmount();

      vi.mocked(getSessions).mockResolvedValue([]);
      render(<SessionsModal onClose={vi.fn()} open user={user} />);
      expect(await screen.findByText("openButton")).toBeInTheDocument();
    });

    it("does not offer it to a guest", async () => {
      render(
        <SessionsModal
          onClose={vi.fn()}
          open
          user={{ id: "guest", is_anonymous: true } as User}
        />,
      );

      expect(await screen.findByText("anonymousDescription")).toBeVisible();
      expect(screen.queryByText("openButton")).not.toBeInTheDocument();
    });

    it("starts at the sign-in step and returns to the list, focus on its button", async () => {
      vi.mocked(getSessions).mockResolvedValue([row("phone", false)]);
      render(<SessionsModal onClose={vi.fn()} open user={user} />);

      await userEvent.click(await screen.findByText("openButton"));
      expect(screen.queryByText("revoke")).not.toBeInTheDocument();
      await userEvent.click(screen.getByText("panel signIn"));

      expect(await screen.findByText("revoke")).toBeInTheDocument();
      expect(screen.getByText("openButton")).toHaveFocus();
    });

    it("names the step in the dialog's description and focuses its title", async () => {
      vi.mocked(getSessions).mockResolvedValue([]);
      render(<SessionsModal onClose={vi.fn()} open user={user} />);
      expect(await screen.findByText("description")).toBeInTheDocument();

      await userEvent.click(await screen.findByText("openButton"));
      expect(screen.getByText("signInStep")).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "title" })).toHaveFocus();

      await userEvent.click(screen.getByText("signed in"));
      expect(screen.getByText("confirmStep")).toBeInTheDocument();
      expect(screen.getByText("panel confirm")).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "title" })).toHaveFocus();
    });

    it("opens at the confirm step for a player back from Google", async () => {
      vi.mocked(getSessions).mockResolvedValue([]);
      render(
        <SessionsModal onClose={vi.fn()} open resumeDeletion user={user} />,
      );

      expect(await screen.findByText("panel confirm")).toBeInTheDocument();
      await waitFor(() => {
        expect(getSessions).toHaveBeenCalled();
      });
    });
  });
});
