import { withResolvers } from "@/lib/__tests__/helpers/with-resolvers";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, it, expect, vi, beforeEach } from "vitest";

import { allowed } from "@/app/actions/__tests__/helpers/played";
import * as gameActions from "@/app/actions/game-actions";
import { HIDDEN_CLUES } from "@/lib/game/clue-reveal";
import * as getClientModule from "@/lib/supabase/get-client";

import { UIPreferencesProvider } from "../contexts/ui-preferences-context";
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
  Link: function MockLink({ children }: { children: React.ReactNode }) {
    return <>{children}</>;
  },
  localeNames: { en: "English", pl: "Polski" },
  routing: { defaultLocale: "pl", locales: ["en", "pl"] },
  usePathname: () => "/en",
  useRouter: () => ({
    back: vi.fn(),
    push: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

// The provider lazily imports Sentry to tag the user; loading the real SDK in the
// middle of a test stalls it for seconds.
vi.mock("@sentry/nextjs", () => ({ setUser: vi.fn() }));

const { mockToastWarning } = vi.hoisted(() => ({ mockToastWarning: vi.fn() }));
vi.mock("@/lib/toast", () => ({
  toast: { error: vi.fn(), info: vi.fn(), warning: mockToastWarning },
}));

// Mock dependencies
vi.mock("@/app/actions/game-actions", () => ({
  getDailyChallenge: vi.fn(),
  getDailyChallengeSSR: vi.fn(),
  initializeGame: vi.fn(),
  resetGame: vi.fn(),
  startGame: vi.fn(),
  submitGuess: vi.fn(),
}));

vi.mock("@/lib/supabase/get-client", () => ({
  getSupabaseClient: vi.fn(),
}));

// The migration dialog is lazy-loaded by the provider and not under test here (it has its
// own tests). Importing the real module takes about 1.4 s cold and several times that on a
// loaded machine, which lands on whichever test is running when the import settles.
vi.mock("@/components/auth/migration-modal", () => ({
  MigrationModal: () => null,
}));

// The provider waits for an idle moment before signing in; jsdom has no requestIdleCallback,
// so the tests run the callback at once (when-idle has its own tests).
vi.mock("../when-idle", () => ({
  whenIdle: (callback: () => void) => {
    callback();
    return vi.fn();
  },
}));

const messages = {
  Auth: {
    register: {
      captchaDescription: "Please verify you are human.",
      captchaTitle: "Verification Required",
      title: "Register",
    },
  },
  GameActions: { rateLimitError: "Too many requests" },
  Migration: {
    cancel: "Skip",
    cancelConfirm: "Are you sure?",
    confirm: "Yes, Merge",
    declineError: "Not saved.",
    description: "Migrate your progress?",
    error: "Failed.",
    success: "Merged!",
    title: "Anonymous Session Detected",
    today: "Today stays.",
  },
};

const VALID_SESSION_ID = "123e4567-e89b-12d3-a456-426614174000";
const VALID_CHALLENGE_ID = "550e8400-e29b-41d4-a716-446655440000";

const CHALLENGE_CLUES = { ...HIDDEN_CLUES, brand: "C____l" };
const SESSION_CLUES = { ...HIDDEN_CLUES, brand: "Ch___l" };
const AFTER_GUESS_CLUES = { ...HIDDEN_CLUES, brand: "Cha__l" };

// Helper component to expose context
function TestComponent() {
  const game = useGame();
  return (
    <div>
      <div data-testid="game-state">{game.gameState}</div>
      <div data-testid="attempts-count">{game.attempts.length}</div>
      <div data-testid="daily-brand">{game.revealedBrand}</div>
      <button
        onClick={async () =>
          game.makeGuess(
            "Test Perfume",
            "Test Brand",
            "f47ac10b-58cc-4372-a567-0e02b2c3d479",
          )
        }
      >
        Guess
      </button>
    </div>
  );
}

function LoadingTestComponent() {
  const game = useGame();
  return <div data-testid="loading">{String(game.loading)}</div>;
}

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <UIPreferencesProvider>{ui}</UIPreferencesProvider>
    </NextIntlClientProvider>,
  );
}

describe("GameProvider", () => {
  const mockChallenge = {
    id: VALID_CHALLENGE_ID,
    revealed: CHALLENGE_CLUES,
  };

  const mockSession = {
    guesses: [],
    imageUrl: "/test.jpg",
    nonce: "nonce-1",
    revealed: SESSION_CLUES,
    sessionId: VALID_SESSION_ID,
  };

  beforeEach(() => {
    vi.resetAllMocks();
    const mockSupabaseClient = {
      auth: {
        getSession: vi.fn().mockResolvedValue({
          data: { session: { user: { id: "test-user" } } },
        }),
        onAuthStateChange: vi.fn().mockReturnValue({
          data: { subscription: { unsubscribe: vi.fn() } },
        }),
        signInAnonymously: vi.fn().mockResolvedValue({
          data: { session: { user: { id: "test-user" } } },
          error: null,
        }),
      },
    };
    vi.mocked(getClientModule.getSupabaseClient).mockResolvedValue(
      mockSupabaseClient as any,
    );
    vi.mocked(gameActions.initializeGame).mockResolvedValue(
      allowed({
        challenge: mockChallenge as any,
        session: mockSession as any,
      }),
    );
    vi.mocked(gameActions.startGame).mockResolvedValue(mockSession as any);
  });

  it("initializes game correctly", async () => {
    renderWithProviders(
      <GameProvider>
        <TestComponent />
      </GameProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("daily-brand")).toHaveTextContent("Ch___l");
    });

    expect(gameActions.initializeGame).toHaveBeenCalled();
  });

  it("does not start again when a server refresh brings new messages", async () => {
    const page = (catalog: typeof messages) => (
      <NextIntlClientProvider locale="en" messages={catalog}>
        <UIPreferencesProvider>
          <GameProvider>
            <TestComponent />
          </GameProvider>
        </UIPreferencesProvider>
      </NextIntlClientProvider>
    );
    const { rerender } = render(page(messages));
    await waitFor(() => {
      expect(screen.getByTestId("daily-brand")).toHaveTextContent("Ch___l");
    });

    rerender(page({ ...messages }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(gameActions.initializeGame).toHaveBeenCalledTimes(1);
  });

  it("handles making a correct guess", async () => {
    const mockGuessResult = {
      answerName: "N°5",
      feedback: {
        allNotesMatch: true,
        brandMatch: true,
        perfumerMatch: "full",
        sharedNotes: 5,
        yearDirection: "equal",
        yearMatch: "correct",
      },
      gameStatus: "won",
      guessedPerfumeDetails: { gender: "Female", year: 1921 },
      guessedPerfumers: ["Polge"],
      imageUrl: "/win.jpg",
      newNonce: "nonce-2",
      result: "correct",
      revealed: { ...HIDDEN_CLUES, brand: "Chanel" },
    };

    vi.mocked(gameActions.submitGuess).mockResolvedValue(
      allowed(mockGuessResult as any),
    );

    renderWithProviders(
      <GameProvider>
        <TestComponent />
      </GameProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("daily-brand")).toHaveTextContent("Ch___l"),
    );

    await userEvent.setup().click(screen.getByText("Guess"));

    await waitFor(() => {
      expect(screen.getByTestId("game-state")).toHaveTextContent("won");
    });
    expect(screen.getByTestId("daily-brand")).toHaveTextContent("Chanel");
  });

  it("uses initialChallenge prop to skip getDailyChallenge roundtrip", async () => {
    const mockInitialChallenge = {
      challenge_date: "2026-02-27",
      grace_deadline_at_utc: "2026-02-28T00:00:00Z",
      id: VALID_CHALLENGE_ID,
      mode: "standard",
      revealed: CHALLENGE_CLUES,
      snapshot_metadata: {},
    };

    renderWithProviders(
      <GameProvider initialChallenge={mockInitialChallenge}>
        <TestComponent />
      </GameProvider>,
    );

    await waitFor(() => {
      // Gate 6: neither initializeGame nor startGame called when initialChallenge is provided.
      // startGame is deferred to the first user action (lazy init).
      expect(gameActions.initializeGame).not.toHaveBeenCalled();
      expect(gameActions.startGame).not.toHaveBeenCalled();
    });

    expect(screen.getByTestId("daily-brand")).toHaveTextContent("C____l");
  });

  it("handles making an incorrect guess", async () => {
    const mockGuessResult = {
      feedback: {
        allNotesMatch: false,
        brandMatch: false,
        perfumerMatch: "none",
        sharedNotes: 0,
        yearDirection: "higher",
        yearMatch: "wrong",
      },
      gameStatus: "active",
      guessedPerfumeDetails: { gender: "Male", year: 2000 },
      imageUrl: "/next.jpg",
      newNonce: "nonce-2",
      result: "incorrect",
      revealed: AFTER_GUESS_CLUES,
    };

    vi.mocked(gameActions.submitGuess).mockResolvedValue(
      allowed(mockGuessResult as any),
    );

    renderWithProviders(
      <GameProvider>
        <TestComponent />
      </GameProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("daily-brand")).toHaveTextContent("Ch___l"),
    );

    await userEvent.setup().click(screen.getByText("Guess"));

    await waitFor(() => {
      expect(screen.getByTestId("attempts-count")).toHaveTextContent("1");
      expect(screen.getByTestId("game-state")).toHaveTextContent("playing");
      expect(screen.getByTestId("daily-brand")).toHaveTextContent("Cha__l");
    });
  });
});

// ---------------------------------------------------------------------------
// State restoration from initialSession (synchronous lazy useState init)
// ---------------------------------------------------------------------------

describe("GameProvider – initialSession state restoration", () => {
  const mockInitialChallenge = {
    challenge_date: "2026-02-27",
    grace_deadline_at_utc: "2026-02-28T00:00:00Z",
    id: VALID_CHALLENGE_ID,
    mode: "standard",
    revealed: CHALLENGE_CLUES,
    snapshot_metadata: {},
  };

  const SERVER_FEEDBACK = {
    allNotesMatch: false,
    brandMatch: false,
    perfumerMatch: "none",
    sharedNotes: 0,
    yearDirection: "higher",
    yearMatch: "wrong",
  };

  const wonGuess = {
    brandName: "Chanel",
    concentration: "EDP",
    feedback: { ...SERVER_FEEDBACK, brandMatch: true, yearMatch: "correct" },
    gender: "Female",
    isCorrect: true,
    perfumeId: "perfume-5",
    perfumeName: "N°5",
    perfumers: ["Jacques Polge"],
    year: 1921,
  };

  const lostGuess = {
    brandName: "SomeBrand",
    concentration: "EDT",
    feedback: SERVER_FEEDBACK,
    gender: "Male",
    isCorrect: false,
    perfumeId: "perfume-x",
    perfumeName: "Wrong Guess",
    perfumers: [],
    year: 2000,
  };

  beforeEach(() => {
    vi.resetAllMocks();
    // The restored state shows before the sign-in, which never settles here.
    vi.mocked(getClientModule.getSupabaseClient).mockReturnValue(
      withResolvers<never>().promise,
    );
  });

  it("initializes gameState as 'won' when last guess is correct", () => {
    const wonSession = {
      answerName: "N°5",
      guesses: [wonGuess],
      imageUrl: "/win.jpg",
      nonce: "nonce-2",
      sessionId: VALID_SESSION_ID,
    };

    renderWithProviders(
      <GameProvider
        initialChallenge={mockInitialChallenge}
        initialSession={wonSession as any}
      >
        <TestComponent />
      </GameProvider>,
    );

    // Synchronous: lazy useState reads initialSession.guesses.at(-1)?.isCorrect
    expect(screen.getByTestId("game-state")).toHaveTextContent("won");
  });

  it("initializes gameState as 'lost' when all 6 guesses used without a win", () => {
    const lostSession = {
      guesses: Array.from({ length: 6 }, () => lostGuess),
      imageUrl: "/lost.jpg",
      nonce: "nonce-7",
      sessionId: VALID_SESSION_ID,
    };

    renderWithProviders(
      <GameProvider
        initialChallenge={mockInitialChallenge}
        initialSession={lostSession as any}
      >
        <TestComponent />
      </GameProvider>,
    );

    expect(screen.getByTestId("game-state")).toHaveTextContent("lost");
  });

  it("populates attempts from session guesses via hydrateAttempts", () => {
    const twoGuessSession = {
      guesses: [lostGuess, lostGuess],
      imageUrl: "/test.jpg",
      nonce: "nonce-3",
      sessionId: VALID_SESSION_ID,
    };

    renderWithProviders(
      <GameProvider
        initialChallenge={mockInitialChallenge}
        initialSession={twoGuessSession as any}
      >
        <TestComponent />
      </GameProvider>,
    );

    // Synchronous: lazy useState initializer calls hydrateAttempts
    expect(screen.getByTestId("attempts-count")).toHaveTextContent("2");
  });

  it("prefers the session clues over the challenge clues", () => {
    const session = {
      guesses: [lostGuess],
      imageUrl: "/test.jpg",
      nonce: "nonce-3",
      revealed: SESSION_CLUES,
      sessionId: VALID_SESSION_ID,
    };

    renderWithProviders(
      <GameProvider
        initialChallenge={mockInitialChallenge}
        initialSession={session as any}
      >
        <TestComponent />
      </GameProvider>,
    );

    expect(screen.getByTestId("daily-brand")).toHaveTextContent("Ch___l");
  });

  it("falls back to the challenge clues without a session", () => {
    renderWithProviders(
      <GameProvider initialChallenge={mockInitialChallenge}>
        <TestComponent />
      </GameProvider>,
    );

    expect(screen.getByTestId("daily-brand")).toHaveTextContent("C____l");
  });
});

// ---------------------------------------------------------------------------
// Error handling
// ---------------------------------------------------------------------------

describe("GameProvider – error handling", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const mockSupabaseClient = {
      auth: {
        getSession: vi.fn().mockResolvedValue({
          data: { session: { user: { id: "test-user" } } },
        }),
        onAuthStateChange: vi.fn().mockReturnValue({
          data: { subscription: { unsubscribe: vi.fn() } },
        }),
        signInAnonymously: vi.fn().mockResolvedValue({
          data: { session: null },
          error: null,
        }),
      },
    };
    vi.mocked(getClientModule.getSupabaseClient).mockResolvedValue(
      mockSupabaseClient as any,
    );
  });

  it("sets loading to false when initializeGame throws", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    vi.mocked(gameActions.initializeGame).mockRejectedValue(
      new Error("Network error"),
    );

    renderWithProviders(
      <GameProvider>
        <LoadingTestComponent />
      </GameProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("loading")).toHaveTextContent("false");
    });
  });

  it("keeps the sign-in valid when the start-up fetch fails and fetches again on retry", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    vi.mocked(gameActions.initializeGame)
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce(
        allowed({
          challenge: {
            id: VALID_CHALLENGE_ID,
            revealed: CHALLENGE_CLUES,
          } as any,
          session: {
            guesses: [],
            imageUrl: "/test.jpg",
            nonce: "nonce-1",
            revealed: SESSION_CLUES,
            sessionId: VALID_SESSION_ID,
          } as any,
        }),
      );

    function RetryTestComponent() {
      const { authFailed, authReady, retryStart, revealedBrand, startFailed } =
        useGame();
      return (
        <div>
          <div data-testid="auth">{`${authReady}/${authFailed}`}</div>
          <div data-testid="start-failed">{String(startFailed)}</div>
          <div data-testid="daily-brand">{revealedBrand}</div>
          <button onClick={() => void retryStart()}>Retry</button>
        </div>
      );
    }

    renderWithProviders(
      <GameProvider>
        <RetryTestComponent />
      </GameProvider>,
    );

    // Signed in, no puzzle: a fetch failure is not a failed sign-in.
    await waitFor(() => {
      expect(screen.getByTestId("auth")).toHaveTextContent("true/false");
    });
    expect(screen.getByTestId("daily-brand")).not.toHaveTextContent("Ch___l");
    // The failure is told apart from a day without a puzzle.
    expect(screen.getByTestId("start-failed")).toHaveTextContent("true");

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.getByTestId("daily-brand")).toHaveTextContent("Ch___l");
    });
    expect(screen.getByTestId("start-failed")).toHaveTextContent("false");
    expect(gameActions.initializeGame).toHaveBeenCalledTimes(2);
  });

  it("tells the player to wait when the start-up fetch is rate limited", async () => {
    vi.mocked(gameActions.initializeGame).mockResolvedValueOnce({
      error: "rate_limited",
      ok: false,
    });

    function StartTestComponent() {
      const { startFailed } = useGame();
      return <div data-testid="start-failed">{String(startFailed)}</div>;
    }

    renderWithProviders(
      <GameProvider>
        <StartTestComponent />
      </GameProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("start-failed")).toHaveTextContent("true");
    });
    expect(mockToastWarning).toHaveBeenCalledWith("Too many requests");
  });
});
