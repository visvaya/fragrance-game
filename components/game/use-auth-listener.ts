"use client";

// eslint-disable-next-line no-restricted-imports -- subscription: onAuthStateChange listener
import { useEffect, type RefObject } from "react";

import { useRouter } from "@/i18n/routing";
import { shouldReloadOnAuthChange } from "@/lib/auth/auth-change-reload";
import { getSupabaseClient } from "@/lib/supabase/get-client";

import { whenIdle } from "./when-idle";

import type { Session, User } from "@supabase/supabase-js";

/**
 * State of the guest check. "signing-in": the token went out with the guest sign-in.
 * "dropped": the player signed in to an account during the check; its session is kept so it
 * can be restored if a guest sign-in already on its way replaces it.
 */
export type GuestCheckState =
  | { readonly kind: "idle" | "running" | "signing-in" }
  | { readonly kind: "dropped"; readonly session: Session | null };

/**
 * Restores the account's session after a guest sign-in that was already on its way replaced
 * it, then reloads so start-up runs with the account.
 * @param session - The account's session from its SIGNED_IN event.
 */
export async function restoreAccountSession(
  session: Session | null,
): Promise<void> {
  try {
    if (session) {
      const supabase = await getSupabaseClient();
      await supabase.auth.setSession({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      });
    }
  } finally {
    globalThis.location.reload();
  }
}

/**
 * Fire-and-forget: updates Sentry user identity once start-up work is done, so the SDK is not
 * fetched during start-up. A failed chunk load only skips the identity.
 * Extracted to module level to avoid promise/no-nesting in the auth state change handler.
 * @param user - The signed-in player, or null after a sign-out.
 * @param idleTimeoutMs - Longest wait for an idle moment.
 */
function updateSentryUser(user: User | null, idleTimeoutMs: number): void {
  whenIdle(() => {
    void import("@/lib/sentry-client")
      .then(({ setClientUser }) => {
        setClientUser(user ? { id: user.id } : null);
        return null;
      })
      .catch(() => null);
  }, idleTimeoutMs);
}

/**
 * Follows sign-ins and sign-outs after start-up: updates the player, refreshes server data,
 * and reloads the page when the game state would belong to someone else.
 * @param options - Hook options.
 * @param options.guestCheck - Guest check state, shared with the provider's sign-in.
 * @param options.idleTimeoutMs - Longest wait before the Sentry identity is updated.
 * @param options.setUser - Sets the provider's player.
 */
export function useAuthListener({
  guestCheck,
  idleTimeoutMs,
  setUser,
}: {
  readonly guestCheck: RefObject<GuestCheckState>;
  readonly idleTimeoutMs: number;
  readonly setUser: (user: User | null) => void;
}): void {
  const router = useRouter();
  useEffect(() => {
    // Use a ref to hold the subscription so the sync cleanup fn can unsubscribe
    // even though the import is async.
    const subscriptionReference = {
      current: null as { unsubscribe: () => void } | null,
    };
    let cancelled = false;
    // Id of the user the client currently plays as; a sign-in as someone else needs a reload.
    let knownUserId: string | null = null;

    void getSupabaseClient().then((supabase) => {
      if (cancelled) return;
      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange((_event, session) => {
        // INITIAL_SESSION fires synchronously when getSession() is first called –
        // initGame already reads it and sets user state there. Calling setUser here
        // would cause a duplicate re-render on every page load.
        const newUser = session?.user ?? null;
        const previousUserId = knownUserId;
        // eslint-disable-next-line fp/no-mutation -- reassigning let tracker to remember the current user across auth events
        knownUserId = newUser?.id ?? null;

        if (_event === "INITIAL_SESSION") return;

        // Anonymous SIGNED_IN comes from this provider's own sign-in (initGame or
        // handleCaptchaVerify), which sets the user; doing it here would render twice.
        const isAnonymousSignIn =
          _event === "SIGNED_IN" && newUser?.is_anonymous === true;
        if (isAnonymousSignIn) return;

        // Signed in to an account before the guest check finished: start-up still waits for
        // the guest token, so start again with the account's session instead. A guest sign-in
        // already on its way would replace that session after the reload; the provider's sign-in
        // restores it and reloads once its request returns.
        const { kind } = guestCheck.current;
        if (
          _event === "SIGNED_IN" &&
          (kind === "running" || kind === "signing-in")
        ) {
          guestCheck.current = { kind: "dropped", session };
          if (kind === "running") globalThis.location.reload();
          return;
        }

        // Signing in as a different user (typically from a guest session): a soft
        // refresh would keep the previous user's game state, so reload the page.
        if (shouldReloadOnAuthChange(previousUserId, _event, newUser)) {
          globalThis.location.reload();
          return;
        }

        setUser(newUser);
        // Lazy fire-and-forget: Sentry user metadata – not time-sensitive.
        // Extracted to module-level fn to avoid promise/no-nesting.
        updateSentryUser(newUser, idleTimeoutMs);

        if (_event === "SIGNED_IN" || _event === "SIGNED_OUT") {
          router.refresh();
        }
      });
      subscriptionReference.current = subscription;
      return null;
    });

    return () => {
      // eslint-disable-next-line fp/no-mutation -- reassigning let flag to cancel pending async import on cleanup
      cancelled = true;
      subscriptionReference.current?.unsubscribe();
    };
  }, [guestCheck, idleTimeoutMs, router, setUser]);
}
