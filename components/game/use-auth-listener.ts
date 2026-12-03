"use client";

// eslint-disable-next-line no-restricted-imports -- subscription: onAuthStateChange listener
import { useEffect, type RefObject } from "react";

import { useRouter } from "@/i18n/routing";
import { shouldReloadOnAuthChange } from "@/lib/auth/auth-change-reload";
import { getSupabaseClient } from "@/lib/supabase/get-client";

import { whenIdle } from "./when-idle";

import type { User } from "@supabase/supabase-js";

/** State of the guest check; "dropped" once the player signed in to an account during it. */
export type GuestCheckState = "idle" | "running" | "dropped";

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
        // the guest token, so start again with the account's session instead.
        if (_event === "SIGNED_IN" && guestCheck.current === "running") {
          guestCheck.current = "dropped";
          globalThis.location.reload();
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
