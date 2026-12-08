import { withResolvers } from "@/lib/__tests__/helpers/with-resolvers";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { allowed } from "@/app/actions/__tests__/helpers/played";
import * as gameActions from "@/app/actions/game-actions";
import { HIDDEN_CLUES } from "@/lib/game/clue-reveal";
import { captureAnalyticsEvent } from "@/components/providers/posthog-provider";
import * as getClientModule from "@/lib/supabase/get-client";

import { UIPreferencesProvider } from "../contexts/ui-preferences-context";
import { useReportDialogOpen } from "@/components/ui/dialog-open-context";

import { useGameActions, useGameState } from "../contexts";
import { GameProvider } from "../game-provider";

/** State and actions of the game, read the way the board components read them. */
const useGame = () => ({ ...useGameState(), ...useGameActions() });

vi.mock("next/navigation", () => ({
  usePathname: () => "/en",
  useRouter: () => ({
    back: vi.fn(),
    push: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/i18n/routing", () => ({
  routing: { defaultLocale: "pl", locales: ["en", "pl"] },
  usePathname: () => "/en",
  useRouter: () => ({
    back: vi.fn(),
    push: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
}));

vi.mock("@/components/providers/posthog-provider", () => ({
  captureAnalyticsEvent: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => ({ setUser: vi.fn() }));

vi.mock("@/app/actions/game-actions", () => ({
  initializeGame: vi.fn(),
  startGame: vi.fn(),
}));

vi.mock("@/lib/supabase/get-client", () => ({ getSupabaseClient: vi.fn() }));

// The migration dialog is lazy-loaded by the provider and not under test here (it has its
// own tests). Importing the real module takes about 1.4 s cold and several times that on a
// loaded machine, which lands on whichever test is running when the import settles.
vi.mock("@/components/auth/migration-modal", () => ({
  MigrationModal: () => null,
}));

vi.mock("../when-idle", () => ({
  whenIdle: (callback: () => void) => {
    callback();
    return vi.fn();
  },
}));

// Captcha protection is on, as in production.
vi.mock("@/lib/public-env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/public-env")>();
  return {
    publicEnv: {
      ...actual.publicEnv,
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: "test-site-key",
    },
  };
});

// Turnstile itself is replaced by buttons that fire its callbacks.
vi.mock("@/components/auth/captcha", () => ({
  Captcha: ({
    appearance,
    onBeforeInteractive,
    onFail,
    onVerify,
  }: {
    appearance: string;
    onBeforeInteractive: () => void;
    onFail: (kind: string) => void;
    onVerify: (token: string) => void;
  }) => (
    <>
      <span data-testid="turnstile-appearance">{appearance}</span>
      <button onClick={() => onFail("challenge")} type="button">
        turnstile-error
      </button>
      <button onClick={() => onBeforeInteractive()} type="button">
        needs-interaction
      </button>
      <button onClick={() => onVerify("turnstile-token")} type="button">
        turnstile-solved
      </button>
      <button onClick={() => onFail("blocked")} type="button">
        turnstile-unavailable
      </button>
    </>
  ),
}));

const messages = {
  Auth: {
    captchaErrors: {
      blocked: "The Cloudflare check could not load.",
      challenge: "Cloudflare could not confirm this browser.",
      server: "The game cannot reach its server right now.",
      unknown: "The verification did not go through.",
    },
    register: {
      captchaDescription: "Please verify you are human.",
      captchaLoading: "Loading verification...",
      captchaReload: "Reload",
      captchaTitle: "Verification Required",
    },
  },
  Migration: { title: "Anonymous Session Detected" },
};

const SSR_CHALLENGE = {
  clues: { ...HIDDEN_CLUES, brand: "C____l" },
  id: "550e8400-e29b-41d4-a716-446655440000",
};

/** Shows the revealed brand and the auth flags the input reads. */
function StateProbe() {
  const game = useGame();
  return (
    <>
      <div data-testid="daily-brand">{game.revealedBrand}</div>
      <div data-testid="auth">
        {game.authReady ? "ready" : "waiting"}
        {game.authFailed ? " failed" : ""}
      </div>
    </>
  );
}

/** Stands in for a dialog (help, sign-in) that the player opens and closes over the game. */
function DialogProbe() {
  const reportDialogOpen = useReportDialogOpen();
  return (
    <>
      <button onClick={() => reportDialogOpen(true)} type="button">
        open-dialog
      </button>
      <button onClick={() => reportDialogOpen(false)} type="button">
        close-dialog
      </button>
    </>
  );
}

function renderProvider(initialChallenge?: typeof SSR_CHALLENGE) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <UIPreferencesProvider>
        <GameProvider
          {...(initialChallenge
            ? { initialChallenge: initialChallenge as never }
            : {})}
        >
          <StateProbe />
          <DialogProbe />
        </GameProvider>
      </UIPreferencesProvider>
    </NextIntlClientProvider>,
  );
}

/**
 * Finds a stand-in Turnstile button, which sits in the hidden dialog until it shows. The
 * dialog module loads dynamically, which on a loaded machine takes over the default 1 s.
 */
async function findTurnstile(name: string) {
  return screen.findByRole("button", { hidden: true, name }, { timeout: 5000 });
}

/** Clicks a stand-in Turnstile button. */
async function clickTurnstile(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.click(await findTurnstile(name));
}

describe("GameProvider anonymous sign-in for a new visitor", () => {
  const signInAnonymously = vi.fn();
  const onAuthStateChange = vi.fn();
  const setSession = vi.fn();

  // The provider loads the dialog lazily; loading it here, under the hook timeout, keeps the
  // first test from paying for the module import out of its own 5 s.
  beforeAll(async () => {
    await import("@/components/auth/auth-captcha-modal");
  });

  beforeEach(() => {
    vi.resetAllMocks();
    signInAnonymously.mockResolvedValue({ error: null });
    onAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });
    const getSession = vi
      .fn()
      // No session yet: a first visit.
      .mockResolvedValueOnce({ data: { session: null } })
      .mockResolvedValue({ data: { session: { user: { id: "anon-user" } } } });
    vi.mocked(getClientModule.getSupabaseClient).mockResolvedValue({
      auth: {
        getSession,
        onAuthStateChange,
        setSession,
        signInAnonymously,
      },
    } as never);
    vi.mocked(gameActions.initializeGame).mockResolvedValue(
      allowed({
        challenge: {
          clues: { ...HIDDEN_CLUES, brand: "C____l" },
          id: "550e8400-e29b-41d4-a716-446655440000",
        },
        session: {
          guesses: [],
          nonce: "nonce",
          revealed: { ...HIDDEN_CLUES, brand: "Ch___l" },
          sessionId: "123e4567-e89b-12d3-a456-426614174000",
        },
      } as never),
    );
  });

  it("signs in once with the Turnstile token and finishes start-up without a reload", async () => {
    const user = userEvent.setup();
    renderProvider();

    // The check runs invisibly first: the dialog is mounted but hidden.
    const solved = await findTurnstile("turnstile-solved");
    expect(signInAnonymously).not.toHaveBeenCalled();

    await user.click(solved);

    await waitFor(() => {
      expect(screen.getByTestId("daily-brand")).toHaveTextContent("Ch___l");
    });
    expect(signInAnonymously).toHaveBeenCalledTimes(1);
    expect(signInAnonymously).toHaveBeenCalledWith({
      options: { captchaToken: "turnstile-token" },
    });
    expect(screen.queryByRole("alertdialog", { hidden: true })).toBeNull();
  });

  it("drops the guest check and reloads when the player signs in to an account meanwhile", async () => {
    const user = userEvent.setup();
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    renderProvider();
    const solved = await findTurnstile("turnstile-solved");

    const listener = onAuthStateChange.mock.calls[0]?.[0] as
      | ((event: string, session: { user: object }) => void)
      | undefined;
    listener?.("SIGNED_IN", { user: { id: "player", is_anonymous: false } });
    expect(reload).toHaveBeenCalledOnce();

    // A token that arrives before the reload must not replace the account's session.
    await user.click(solved);
    expect(signInAnonymously).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("keeps the account's session when the guest sign-in was already on its way", async () => {
    const user = userEvent.setup();
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    const guestSignIn = withResolvers<{ error: null }>();
    signInAnonymously.mockReturnValue(guestSignIn.promise);
    setSession.mockResolvedValue({ error: null });
    renderProvider();
    await user.click(await findTurnstile("turnstile-solved"));
    expect(signInAnonymously).toHaveBeenCalledOnce();

    const listener = onAuthStateChange.mock.calls[0]?.[0] as
      | ((event: string, session: object) => void)
      | undefined;
    const account = {
      access_token: "account-access",
      refresh_token: "account-refresh",
      user: { id: "player", is_anonymous: false },
    };
    listener?.("SIGNED_IN", account);
    // The guest response would land after an immediate reload and replace the session.
    expect(reload).not.toHaveBeenCalled();

    await act(async () => {
      guestSignIn.resolve({ error: null });
      await guestSignIn.promise;
    });

    await waitFor(() => {
      expect(reload).toHaveBeenCalledOnce();
    });
    expect(setSession).toHaveBeenCalledWith({
      access_token: "account-access",
      refresh_token: "account-refresh",
    });
    expect(screen.queryByTestId("daily-brand")).not.toHaveTextContent("Ch___l");
    vi.unstubAllGlobals();
  });

  it("reports how long the check took, once, with the stage at the token", async () => {
    const user = userEvent.setup();
    renderProvider();

    await clickTurnstile(user, "turnstile-solved");
    await waitFor(() => {
      expect(screen.getByTestId("daily-brand")).toHaveTextContent("Ch___l");
    });

    const calls = vi
      .mocked(captureAnalyticsEvent)
      .mock.calls.filter(([event]) => event === "captcha_verified");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[1]).toEqual({
      duration_ms: expect.any(Number),
      stage: "pending",
    });
  });

  it("reports the check only for the first token", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    signInAnonymously.mockResolvedValueOnce({
      error: { message: "captcha protection: request disallowed" },
    });
    const user = userEvent.setup();
    renderProvider();

    await clickTurnstile(user, "turnstile-solved");
    await clickTurnstile(user, "turnstile-solved");
    await waitFor(() => {
      expect(screen.getByTestId("daily-brand")).toHaveTextContent("Ch___l");
    });

    expect(
      vi
        .mocked(captureAnalyticsEvent)
        .mock.calls.filter(([event]) => event === "captcha_verified"),
    ).toHaveLength(1);
  });

  it("shows the dialog only when Cloudflare asks for interaction", async () => {
    const user = userEvent.setup();
    renderProvider();

    const needsInteraction = await findTurnstile("needs-interaction");
    expect(screen.queryByRole("alertdialog")).toBeNull();

    await user.click(needsInteraction);
    // The dialog waits a moment in case the check passes on its own.
    expect(screen.queryByRole("alertdialog")).toBeNull();

    expect(
      await screen.findByRole("alertdialog", {}, { timeout: 3000 }),
    ).toHaveTextContent("Verification Required");
  });

  it("waits unseen while another dialog is open and shows once it closes", async () => {
    const user = userEvent.setup();
    renderProvider();
    const needsInteraction = await findTurnstile("needs-interaction");

    await user.click(screen.getByRole("button", { name: "open-dialog" }));
    await user.click(needsInteraction);
    // Longer than the dialog's own wait before it shows.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 2500)));
    expect(screen.queryByRole("alertdialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: "close-dialog" }));
    expect(await screen.findByRole("alertdialog")).toHaveFocus();
  });

  it("never shows the dialog when the token comes soon after the request for a click", async () => {
    const user = userEvent.setup();
    renderProvider();

    await user.click(await findTurnstile("needs-interaction"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await clickTurnstile(user, "turnstile-solved");

    await waitFor(() => {
      expect(screen.getByTestId("daily-brand")).toHaveTextContent("Ch___l");
    });
    // Past the delay the dialog would have shown by now.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("keeps a dialog shown just before the token in view for a moment", async () => {
    const user = userEvent.setup();
    renderProvider();

    await user.click(await findTurnstile("needs-interaction"));
    await screen.findByRole("alertdialog", {}, { timeout: 3000 });
    await clickTurnstile(user, "turnstile-solved");

    // Closing: still drawn, no longer taking input, gone after its shortest time and fade.
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(
      screen.getByRole("alertdialog", { hidden: true }),
    ).toBeInTheDocument();
    await waitFor(
      () => {
        expect(screen.queryByRole("alertdialog", { hidden: true })).toBeNull();
      },
      { timeout: 3000 },
    );
  });

  it("keeps the dialog closed during a slow sign-in after the token", async () => {
    signInAnonymously.mockImplementation(
      async () =>
        new Promise((resolve) => {
          setTimeout(() => resolve({ error: null }), 1500);
        }),
    );
    const user = userEvent.setup();
    renderProvider();

    await user.click(await findTurnstile("needs-interaction"));
    await clickTurnstile(user, "turnstile-solved");
    // Past the delay of the "attention" stage, with the sign-in still running.
    await new Promise((resolve) => setTimeout(resolve, 1200));

    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() => {
      expect(screen.getByTestId("daily-brand")).toHaveTextContent("Ch___l");
    });
  });

  it("asks again with the dialog visible when the sign-in is rejected", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    signInAnonymously.mockResolvedValueOnce({
      error: { message: "captcha protection: request disallowed" },
    });
    const user = userEvent.setup();
    renderProvider();

    await clickTurnstile(user, "turnstile-solved");

    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Please verify you are human.",
    );
    expect(gameActions.initializeGame).not.toHaveBeenCalled();

    // The widget comes back visible, so the dialog is never an empty box.
    expect(screen.getByTestId("turnstile-appearance")).toHaveTextContent(
      "always",
    );

    // A fresh token after the rejection completes the start-up.
    await clickTurnstile(user, "turnstile-solved");
    await waitFor(() => {
      expect(screen.getByTestId("daily-brand")).toHaveTextContent("Ch___l");
    });
    expect(signInAnonymously).toHaveBeenCalledTimes(2);
  });

  it("stops after two rejected sign-ins and offers a reload", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    signInAnonymously.mockResolvedValue({
      error: { message: "captcha protection: request disallowed" },
    });
    const user = userEvent.setup();
    renderProvider();

    await clickTurnstile(user, "turnstile-solved");
    await clickTurnstile(user, "turnstile-solved");

    expect(
      await screen.findByRole("button", { name: "Reload" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { hidden: true, name: "turnstile-solved" }),
    ).toBeNull();
    expect(signInAnonymously).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "The verification did not go through.",
    );
    expect(screen.getByTestId("auth")).toHaveTextContent("waiting failed");
  });

  it("says the server is unreachable, not that the check failed, when sign-in is down", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    signInAnonymously.mockResolvedValue({
      error: { message: "name resolution failed", status: 503 },
    });
    const user = userEvent.setup();
    renderProvider();

    await clickTurnstile(user, "turnstile-solved");
    await clickTurnstile(user, "turnstile-solved");

    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "The game cannot reach its server right now.",
    );
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("offers a reload when the widget reports an error", async () => {
    const user = userEvent.setup();
    renderProvider();

    await clickTurnstile(user, "turnstile-error");

    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Cloudflare could not confirm this browser.",
    );
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    expect(signInAnonymously).not.toHaveBeenCalled();
  });

  it("offers a reload when the Turnstile script cannot load", async () => {
    const user = userEvent.setup();
    renderProvider();

    await clickTurnstile(user, "turnstile-unavailable");

    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "The Cloudflare check could not load.",
    );
    expect(screen.getByTestId("auth")).toHaveTextContent("waiting failed");
    expect(signInAnonymously).not.toHaveBeenCalled();
  });

  it("marks auth ready after the token on the SSR path without fetching the challenge", async () => {
    const user = userEvent.setup();
    renderProvider(SSR_CHALLENGE);
    expect(screen.getByTestId("auth")).toHaveTextContent("waiting");

    await clickTurnstile(user, "turnstile-solved");

    await waitFor(() => {
      expect(screen.getByTestId("auth")).toHaveTextContent("ready");
    });
    expect(gameActions.initializeGame).not.toHaveBeenCalled();
  });
});
