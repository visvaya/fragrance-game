import { render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { deleteAccount } from "@/app/actions/account-actions";

import { DeleteAccountPanel, type DeleteStep } from "../delete-account-panel";
import { reloadAfterSignOut } from "../signed-out-notice";

const { mockSignOut, mockToast } = vi.hoisted(() => ({
  mockSignOut: vi.fn(),
  mockToast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/lib/toast", () => ({ toast: mockToast }));
vi.mock("@/app/actions/account-actions", () => ({ deleteAccount: vi.fn() }));
vi.mock("../signed-out-notice", () => ({ reloadAfterSignOut: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signOut: mockSignOut } }),
}));
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: { email?: string }) =>
    values?.email ? `${key} ${values.email}` : key,
}));
// The sign-in form has its own tests; here it only reports a successful sign-in.
vi.mock("../login-form", () => ({
  LoginForm: ({
    nextPath,
    onSuccess,
  }: {
    nextPath?: string;
    onSuccess?: () => void;
  }) => (
    <button data-next={nextPath} onClick={onSuccess} type="button">
      sign in
    </button>
  ),
}));

/** The panel under a parent that owns the step, as the sessions dialog does. */
function Harness({
  initialStep,
  onBack,
}: {
  readonly initialStep: DeleteStep;
  readonly onBack: () => void;
}) {
  const [step, setStep] = useState<DeleteStep>(initialStep);
  return (
    <>
      <p>step {step}</p>
      <DeleteAccountPanel
        email="ann@example.com"
        onBack={onBack}
        onStepChange={setStep}
        step={step}
      />
    </>
  );
}

const renderPanel = (initialStep: DeleteStep = "signIn") => {
  const onBack = vi.fn();
  render(<Harness initialStep={initialStep} onBack={onBack} />);
  return { onBack };
};

describe("DeleteAccountPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSignOut.mockResolvedValue({ error: null });
  });

  it("asks to sign in again first, and sends Google back to the confirm step", () => {
    renderPanel();

    expect(screen.getByText("step signIn")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "sign in" })).toHaveAttribute(
      "data-next",
      "/?account=delete",
    );
  });

  it("moves to the confirm step after signing in, naming the account", async () => {
    renderPanel();

    await userEvent.click(screen.getByRole("button", { name: "sign in" }));

    expect(screen.getByText("account ann@example.com")).toBeInTheDocument();
    expect(screen.getByLabelText("inputLabel")).toBeInTheDocument();
  });

  it("starts at the confirm step when the player is back from Google", () => {
    renderPanel("confirm");

    expect(screen.getByLabelText("inputLabel")).toBeInTheDocument();
  });

  it.each(["delete", "DELETE", "  usuń ", "Usuń"])(
    "enables the button for %j",
    async (word) => {
      renderPanel("confirm");
      const submit = screen.getByRole("button", { name: "submit" });
      expect(submit).toBeDisabled();

      await userEvent.type(screen.getByLabelText("inputLabel"), word);

      expect(submit).toBeEnabled();
    },
  );

  it("keeps the button disabled for another word", async () => {
    renderPanel("confirm");

    await userEvent.type(screen.getByLabelText("inputLabel"), "remove");

    expect(screen.getByRole("button", { name: "submit" })).toBeDisabled();
  });

  it("goes back to signing in when the sign-in is too old", async () => {
    vi.mocked(deleteAccount).mockResolvedValue({ error: "reauth", ok: false });
    renderPanel("confirm");

    await userEvent.type(screen.getByLabelText("inputLabel"), "delete");
    await userEvent.click(screen.getByRole("button", { name: "submit" }));

    expect(mockToast.error).toHaveBeenCalledWith("reauthNeeded");
    expect(screen.getByText("step signIn")).toBeInTheDocument();
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it("goes back to signing in when the session is gone", async () => {
    vi.mocked(deleteAccount).mockResolvedValue({
      error: "unauthenticated",
      ok: false,
    });
    renderPanel("confirm");

    await userEvent.type(screen.getByLabelText("inputLabel"), "delete");
    await userEvent.click(screen.getByRole("button", { name: "submit" }));

    expect(mockToast.error).toHaveBeenCalledWith("reauthNeeded");
    expect(screen.getByText("step signIn")).toBeInTheDocument();
  });

  it("shows an error and stays on the step when the deletion fails", async () => {
    vi.mocked(deleteAccount).mockResolvedValue({ error: "failed", ok: false });
    renderPanel("confirm");

    await userEvent.type(screen.getByLabelText("inputLabel"), "delete");
    await userEvent.click(screen.getByRole("button", { name: "submit" }));

    expect(mockToast.error).toHaveBeenCalledWith("failed");
    expect(screen.getByLabelText("inputLabel")).toBeInTheDocument();
  });

  it("shows an error when the action itself throws, for instance on the rate limit", async () => {
    vi.mocked(deleteAccount).mockRejectedValue(new Error("Rate limit"));
    renderPanel("confirm");

    await userEvent.type(screen.getByLabelText("inputLabel"), "delete");
    await userEvent.click(screen.getByRole("button", { name: "submit" }));

    expect(mockToast.error).toHaveBeenCalledWith("failed");
  });

  it("signs out locally and reloads once the account is deleted", async () => {
    vi.mocked(deleteAccount).mockResolvedValue({ ok: true });
    renderPanel("confirm");

    await userEvent.type(screen.getByLabelText("inputLabel"), "usuń");
    await userEvent.click(screen.getByRole("button", { name: "submit" }));

    await waitFor(() => {
      expect(reloadAfterSignOut).toHaveBeenCalledWith(
        { error: null },
        "accountDeleted",
      );
    });
    expect(deleteAccount).toHaveBeenCalledWith("usuń");
    expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("returns to the session list on cancel", async () => {
    const { onBack } = renderPanel("confirm");

    await userEvent.click(screen.getByRole("button", { name: "cancel" }));

    expect(onBack).toHaveBeenCalledOnce();
  });

  it.each(["signIn", "confirm"] as const)(
    "offers the way back to the session list above the %s step",
    async (step) => {
      const { onBack } = renderPanel(step);

      const back = screen.getByRole("button", { name: "back" });
      const first = screen.getAllByRole("button")[0];
      await userEvent.click(back);

      expect(first).toBe(back);
      expect(onBack).toHaveBeenCalledOnce();
    },
  );

  it("has no cancel button at the sign-in step, where the back link leads out", () => {
    renderPanel();

    expect(screen.queryByRole("button", { name: "cancel" })).toBeNull();
  });
});
