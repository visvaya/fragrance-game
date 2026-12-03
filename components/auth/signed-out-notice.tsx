"use client";

import { useTranslations } from "next-intl";

import { useMountEffect } from "@/lib/hooks/use-mount-effect";
import { toast } from "@/lib/toast";

/** Set just before the reload that follows a sign-out, read once by the next page. */
const SIGNED_OUT_KEY = "eauxle_signed_out";

/**
 * Reloads the page after a sign-out and, when it worked, leaves a one-time mark, so the
 * reloaded page can say so (a toast shown before the reload would vanish with the page).
 * @param result - What `auth.signOut()` returned; on an error the session is kept.
 * @param result.error - The sign-out error, if any.
 */
export function reloadAfterSignOut(result: { error: unknown }): void {
  try {
    if (result.error === null) sessionStorage.setItem(SIGNED_OUT_KEY, "1");
  } catch {
    // Storage can be unavailable (private mode); the reload still signs the player out.
  }
  globalThis.location.reload();
}

/** Shows "signed out" once on the page loaded by `reloadAfterSignOut`. */
export function SignedOutNotice() {
  const t = useTranslations("Header");

  useMountEffect(() => {
    try {
      if (sessionStorage.getItem(SIGNED_OUT_KEY) === null) return;
      sessionStorage.removeItem(SIGNED_OUT_KEY);
    } catch {
      return;
    }
    toast.success(t("signedOut"));
  });

  return null;
}
