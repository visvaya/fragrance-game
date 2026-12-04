"use client";

import {
  useState,
  // eslint-disable-next-line no-restricted-imports -- subscription: onAuthStateChange listener; orchestration: async auth+challenge+session init
  useEffect,
  useEffectEvent,
  useReducer,
  useRef,
  type Dispatch,
  type ReactNode,
} from "react";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";

import { initializeGame, startGame } from "@/app/actions/game-actions";
import { captureAnalyticsEvent } from "@/components/providers/posthog-provider";
import type { TurnstileErrorKind } from "@/lib/auth/turnstile-error";
import type {
  DailyChallenge,
  StartGameResponse,
} from "@/lib/game/move-results";
import { MAX_GUESSES } from "@/lib/constants";
import {
  gameSessionReducer,
  initialGameSessionState,
  type GameSessionAction,
} from "@/lib/game/game-session-state";
import { publicEnv } from "@/lib/public-env";
import { toast } from "@/lib/toast";
import { getSupabaseClient } from "@/lib/supabase/get-client";

import {
  measureAnonAuth,
  signInAnonymousPlayer,
  signInWithToken,
} from "./anonymous-auth";
import { reportCaptchaVerified } from "./report-captcha-verified";
import {
  CAPTCHA_DIALOG_TIMING,
  CAPTCHA_TIMED_STAGES,
  useCaptchaStage,
} from "./use-captcha-stage";
import { DialogOpenContext } from "@/components/ui/dialog-open-context";
import {
  type GuestCheckState,
  restoreAccountSession,
  useAuthListener,
} from "./use-auth-listener";
import { whenIdle } from "./when-idle";

import {
  GameStateProvider,
  useGameState,
  GameActionsProvider,
  useGameActions,
  useUIPreferences,
} from "./contexts";

import type { User } from "@supabase/supabase-js";

// Lazy-loaded modals – not needed for first render, keep them out of critical path
const MigrationModal = dynamic(
  async () =>
    import("@/components/auth/migration-modal").then((module_) => ({
      default: module_.MigrationModal,
    })),
  { ssr: false },
);
const AuthCaptchaModal = dynamic(
  async () =>
    import("@/components/auth/auth-captcha-modal").then((module_) => ({
      default: module_.AuthCaptchaModal,
    })),
  { ssr: false },
);

/** Longest wait for an idle moment before the anonymous sign-in starts anyway. */
const AUTH_IDLE_TIMEOUT_MS = 2000;
/** Sign-in attempts with a fresh Turnstile token before the dialog offers a reload. */
const MAX_SIGN_IN_ATTEMPTS = 2;
/** Longest the board stays in its loading state while start-up runs. */
const INIT_SAFETY_TIMEOUT_MS = 15_000;

/**
 * Backward-compatible unified hook
 * Combines all three contexts for components not yet migrated
 */
export function useGame() {
  const state = useGameState();
  const actions = useGameActions();
  const ui = useUIPreferences();

  // Map new context values to old interface
  return {
    ...state,
    ...actions,
    ...ui,
    // Provide getter functions for backward compatibility
    getBlurLevel: () => state.blurLevel,
    getPotentialScore: () => state.potentialScore,
    getRevealedBrand: () => state.revealedBrand,
    getRevealedPerfumer: () => state.revealedPerfumer,
    getRevealedYear: () => state.revealedYear,
  };
}

/**
 * Fetches the daily challenge and game session when the page came without an SSR challenge.
 * Includes one automatic retry when the challenge arrives but the session fails.
 * @param onRateLimited - Tells the player to wait when the fetch was rate limited.
 */
async function fetchChallengeAndSession(onRateLimited: () => void): Promise<{
  challenge: DailyChallenge | null;
  session: StartGameResponse | null;
} | null> {
  const started = await initializeGame();
  if (!started.ok) {
    onRateLimited();
    return null;
  }
  const { challenge, session } = started.value;

  // Retry if challenge arrived but session failed (cookies not yet processed)
  if (challenge && session == null) {
    console.warn(
      "[GameProvider] Got challenge but no session. Retrying session creation...",
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    const retrySession = await startGame(challenge.id).catch(
      (error: unknown) => {
        console.error("[GameProvider] Retry startGame failed:", error);
        return null;
      },
    );
    return { challenge, session: retrySession };
  }
  return { challenge, session };
}

/**
 * Finishes start-up once the player is signed in. With an SSR challenge the game session
 * starts lazily on the first move; without one, the challenge and session are fetched now.
 * A failed fetch leaves the board without a puzzle (the input offers a retry) but still
 * marks the sign-in as done, because it succeeded.
 * @param initialChallenge - Challenge rendered on the server, if any.
 * @param dispatch - Game session reducer dispatch.
 * @param setAuthReady - Marks the sign-in as done for the lazy session start.
 * @param onRateLimited - Tells the player to wait when the fetch was rate limited.
 * @returns True when the fetch failed, as opposed to a day without a puzzle.
 */
async function finishInit(
  initialChallenge: DailyChallenge | null | undefined,
  dispatch: Dispatch<GameSessionAction>,
  setAuthReady: (ready: boolean) => void,
  onRateLimited: () => void,
): Promise<boolean> {
  if (initialChallenge) {
    captureAnalyticsEvent("daily_challenge_viewed", {
      challenge_number: initialChallenge.id,
    });
    setAuthReady(true);
    performance.mark("eauxle:session_ready");
    return false;
  }

  performance.mark("eauxle:game_fetch_start");
  const fetched = await fetchChallengeAndSession(onRateLimited).catch(
    (error: unknown) => {
      console.error(
        "[GameProvider] Fetching the daily challenge failed:",
        error,
      );
      return null;
    },
  );
  const { challenge, session } = fetched ?? { challenge: null, session: null };
  performance.mark("eauxle:game_fetch_end");
  performance.measure(
    "eauxle.game_fetch",
    "eauxle:game_fetch_start",
    "eauxle:game_fetch_end",
  );
  if (challenge && session) {
    captureAnalyticsEvent("daily_challenge_viewed", {
      challenge_number: challenge.id,
    });
    dispatch({ challenge, session, type: "sessionHydrated" });
  }
  setAuthReady(true);
  dispatch({ type: "sessionReady" });
  performance.mark("eauxle:session_ready");
  return fetched === null;
}

/**
 * GameProvider - Main orchestrator that manages state and coordinates contexts
 * All state lives here as single source of truth
 * Contexts receive state and the dispatch function as props
 */
export function GameProvider({
  children,
  initialChallenge,
  initialImageUrl,
  initialSession,
}: Readonly<{
  children: ReactNode;
  initialChallenge?: DailyChallenge | null;
  initialImageUrl?: string | null;
  initialSession?: StartGameResponse | null;
}>) {
  // === Core Game State (Single Source of Truth) ===
  // The lazy initializer populates the state synchronously from initialSession on the very
  // first render: no empty-state flash, no extra useEffect re-render cycle.
  const [game, dispatch] = useReducer(
    gameSessionReducer,
    {
      initialChallenge,
      initialImageUrl,
      initialSession,
    },
    initialGameSessionState,
  );
  const [loading, setLoading] = useState(!initialChallenge);
  /** True once anonymous auth JWT is confirmed – gates lazy startGame in game-actions-context */
  const [authReady, setAuthReady] = useState(
    initialSession !== null && initialSession !== undefined,
  );
  const [user, setUser] = useState<User | null>(null);
  /** True when the sign-in gave up: the input drops a guess queued for it. */
  const [authFailed, setAuthFailed] = useState(false);
  const [startFailed, setStartFailed] = useState(false);
  const tActions = useTranslations("GameActions");
  const warnRateLimited = () => toast.warning(tActions("rateLimitError"));
  // The start-up effect runs once; the current messages need not restart it.
  const warnStartRateLimited = useEffectEvent(warnRateLimited);
  const [captcha, captchaDispatch] = useCaptchaStage();
  // Dialogs open over the game; the guest check waits until the last one closes.
  const [openDialogs, setOpenDialogs] = useState(0);
  const reportDialogOpen = (open: boolean) =>
    setOpenDialogs((count) => count + (open ? 1 : -1));
  // Turnstile can deliver a second token (refresh) while a sign-in is on its way; once the
  // player signed in to an account, no token may replace the account's session (see the type).
  const guestCheck = useRef<GuestCheckState>({ kind: "idle" });
  // Start of the Turnstile check; cleared once reported, so the duration is sent once per page.
  const captchaStartedAt = useRef<number | null>(null);

  const failAuth = (kind: TurnstileErrorKind) => {
    captchaDispatch({ at: performance.now(), kind, type: "fail" });
    setAuthFailed(true);
    setLoading(false);
  };

  const handleCaptchaVerify = async (token: string) => {
    if (guestCheck.current.kind !== "running") return;
    guestCheck.current = { kind: "signing-in" };
    reportCaptchaVerified(captchaStartedAt, captcha.stage);
    // Closed before the sign-in, so a timer of a waiting stage cannot open it during a slow one.
    captchaDispatch({ at: performance.now(), type: "close" });
    const result = await signInWithToken(token);
    const afterSignIn = guestCheck.current as GuestCheckState;
    if (afterSignIn.kind === "dropped") {
      await restoreAccountSession(afterSignIn.session);
      return;
    }

    if (!result.ok) {
      guestCheck.current = { kind: "running" };
      console.error("Anonymous sign-in with captcha failed:", result.message);
      if (captcha.attempt + 1 >= MAX_SIGN_IN_ATTEMPTS) {
        failAuth(result.unavailable ? "server" : "unknown");
      } else {
        captchaDispatch({ at: performance.now(), type: "ask-again" });
      }
      return;
    }

    guestCheck.current = { kind: "idle" };
    if (result.user) setUser(result.user);
    // The player is signed in now: a failure from here on is a start-up error, not a failed
    // verification, so it is logged like initGame's and the dialog stays closed.
    const safetyTimeout = initialChallenge
      ? undefined
      : setTimeout(() => setLoading(false), INIT_SAFETY_TIMEOUT_MS);
    try {
      setStartFailed(
        await finishInit(
          initialChallenge,
          dispatch,
          setAuthReady,
          warnRateLimited,
        ),
      );
    } catch (error) {
      console.error("Failed to init game after the sign-in", error);
    } finally {
      clearTimeout(safetyTimeout);
      // Only the path without an SSR challenge kept the board in its loading state.
      if (!initialChallenge) setLoading(false);
    }
  };

  // Fetches the challenge again after a start-up without an SSR challenge came back empty.
  const retryStart = async () => {
    setLoading(true);
    try {
      setStartFailed(
        await finishInit(null, dispatch, setAuthReady, warnRateLimited),
      );
    } finally {
      setLoading(false);
    }
  };

  // Moves the dialog on from a stage that only waits (see CAPTCHA_TIMED_STAGES), and removes
  // a closing dialog once it has stayed its shortest time and faded out.
  const { closingHoldMs, stage: captchaStage } = captcha;
  useEffect(() => {
    if (closingHoldMs !== null) {
      const timer = setTimeout(
        () => captchaDispatch({ type: "closed" }),
        closingHoldMs + CAPTCHA_DIALOG_TIMING.fadeMs,
      );
      return () => clearTimeout(timer);
    }
    if (captchaStage !== "pending" && captchaStage !== "attention") return;
    const timer = setTimeout(
      () =>
        captchaDispatch({
          at: performance.now(),
          from: captchaStage,
          type: "elapsed",
        }),
      CAPTCHA_TIMED_STAGES[captchaStage].delayMs,
    );
    return () => clearTimeout(timer);
  }, [captchaDispatch, captchaStage, closingHoldMs]);

  useAuthListener({ guestCheck, idleTimeoutMs: AUTH_IDLE_TIMEOUT_MS, setUser });

  // Initialize Game (with proper auth sequencing). Runs at the player's first interaction or
  // when the browser is idle after start-up, so the sign-in does not compete with hydration;
  // a guess or skip made earlier is queued in game-input (pendingAction) until authReady.
  useEffect(() => {
    const initGame = async () => {
      performance.mark("eauxle:init_start");
      // The captcha branch hands the rest of start-up to handleCaptchaVerify.
      const awaitingCaptcha = { current: false };

      const safetyTimeout = setTimeout(() => {
        console.warn("[GameProvider] initGame safety timeout reached!");
        setLoading(false);
      }, INIT_SAFETY_TIMEOUT_MS);

      try {
        // Dynamic import via getSupabaseClient(): keeps Supabase out of the critical render path.
        const supabase = await getSupabaseClient();
        const {
          data: { session: existingSession },
        } = await supabase.auth.getSession();
        performance.mark("eauxle:session_check_end");
        performance.measure(
          "eauxle.session_check",
          "eauxle:init_start",
          "eauxle:session_check_end",
        );

        // One-time cleanup of keys from the former client-side guest tracking.
        try {
          localStorage.removeItem("eauxle_anon_player_id");
          sessionStorage.removeItem("eauxle_declined_anon_attempts");
        } catch {
          // Storage can be unavailable (private mode); nothing to clean then.
        }

        if (existingSession) {
          setUser(existingSession.user);
        } else if (publicEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY) {
          // Supabase requires a captcha token for anonymous sign-in: the invisible widget
          // gets one and handleCaptchaVerify signs in and finishes the initialization.
          awaitingCaptcha.current = true;
          captchaStartedAt.current = performance.now();
          guestCheck.current = { kind: "running" };
          captchaDispatch({ type: "start" });
          return;
        } else {
          const result = await measureAnonAuth(async () =>
            signInAnonymousPlayer(supabase, null),
          );
          if (!result.ok) {
            console.error("Anonymous auth failed:", result.message);
            setAuthFailed(true);
            return;
          }
          if (result.user) setUser(result.user);
        }

        setStartFailed(
          await finishInit(
            initialChallenge,
            dispatch,
            setAuthReady,
            warnStartRateLimited,
          ),
        );
      } catch (error) {
        console.error("Failed to init game", error);
        setAuthFailed(true);
      } finally {
        performance.mark("eauxle:init_end");
        clearTimeout(safetyTimeout);
        // With an SSR challenge the board never waited for start-up; clearing loading here
        // could end the spinner of a guess already in flight.
        if (!initialChallenge && !awaitingCaptcha.current) setLoading(false);
      }
    };
    return whenIdle(() => void initGame(), AUTH_IDLE_TIMEOUT_MS);
    // initGame is defined inside this effect and only needs to run once on mount; the dispatch is
    // stable
  }, [captchaDispatch, initialChallenge]);

  // The daily perfume with the session's current image; React Compiler keeps it stable.
  const activePerfume = { ...game.dailyPerfume, imageUrl: game.imageUrl };

  return (
    <GameStateProvider
      attempts={game.attempts}
      authFailed={authFailed}
      authReady={authReady}
      clues={game.clues}
      dailyPerfume={activePerfume}
      gameState={game.gameState}
      loading={loading}
      maxAttempts={MAX_GUESSES}
      puzzle={game.puzzle}
      sessionId={game.sessionId}
      sessionReady={game.sessionReady}
      startFailed={startFailed}
      user={user}
    >
      <GameActionsProvider
        attempts={game.attempts}
        authReady={authReady}
        challengeId={initialChallenge?.id ?? null}
        dispatch={dispatch}
        gameState={game.gameState}
        maxAttempts={MAX_GUESSES}
        nonce={game.nonce}
        puzzle={game.puzzle}
        retryStart={retryStart}
        sessionId={game.sessionId}
        setLoading={setLoading}
      >
        {/* While the captcha dialog is visible, the game behind it is out of reach of the
            keyboard and assistive technology, as aria-modal promises. */}
        <DialogOpenContext value={reportDialogOpen}>
          <div
            className="contents"
            inert={
              openDialogs === 0 &&
              captchaStage !== "none" &&
              captchaStage !== "pending" &&
              captchaStage !== "attention"
            }
          >
            {children}
          </div>
          {captchaStage === "none" ? null : (
            <AuthCaptchaModal
              closingHoldMs={closingHoldMs}
              deferred={openDialogs > 0}
              failure={captcha.failure}
              key={captcha.attempt}
              onFail={failAuth}
              onNeedsAttention={() =>
                captchaDispatch({ at: performance.now(), type: "attention" })
              }
              onVerify={(token) => void handleCaptchaVerify(token)}
              stage={captchaStage}
              widgetVisible={captcha.attempt > 0}
            />
          )}
          <MigrationModal />
        </DialogOpenContext>
      </GameActionsProvider>
    </GameStateProvider>
  );
}
