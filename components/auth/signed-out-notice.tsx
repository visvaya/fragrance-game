"use client";

import { useTranslations } from "next-intl";

import { useMountEffect } from "@/lib/hooks/use-mount-effect";
import { toast } from "@/lib/toast";

/** Set just before the reload that follows a sign-out, read once by the next page; holds which message to show. */
const SIGNED_OUT_KEY = "eauxle_signed_out";

/** Takes the mark `reloadAfterSignOut` left: the message to show, or null when there is none. */
function takeNotice(): string | null {
  try {
    const notice = sessionStorage.getItem(SIGNED_OUT_KEY);
    if (notice !== null) sessionStorage.removeItem(SIGNED_OUT_KEY);
    return notice;
  } catch {
    return null;
  }
}

/**
 * Reloads the page after a sign-out and, when it worked, leaves a one-time mark, so the
 * reloaded page can say so (a toast shown before the reload would vanish with the page).
 * @param result - What `auth.signOut()` returned; on an error the session is kept.
 * @param result.error - The sign-out error, if any.
 * @param notice - Which message the reloaded page shows.
 */
export function reloadAfterSignOut(
  result: { error: unknown },
  notice: "accountDeleted" | "signedOut" = "signedOut",
): void {
  try {
    if (result.error === null) sessionStorage.setItem(SIGNED_OUT_KEY, notice);
  } catch {
    // Storage can be unavailable (private mode); the reload still signs the player out.
  }
  globalThis.location.reload();
}

/** Shows "signed out" (or "account deleted") once on the page loaded by `reloadAfterSignOut`. */
export function SignedOutNotice() {
  const t = useTranslations("Header");

  useMountEffect(() => {
    const notice = takeNotice();
    if (notice === null) return;
    toast.success(
      t(notice === "accountDeleted" ? "accountDeleted" : "signedOut"),
    );
  });

  return null;
}
