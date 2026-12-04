"use client";

// eslint-disable-next-line no-restricted-imports -- url params: watches URL search params and hash for Supabase auth errors
import { Suspense, useEffect } from "react";

import { useSearchParams } from "next/navigation";

import { useTranslations } from "next-intl";
import { authErrorKey } from "@/lib/auth/auth-error-key";
import { toast } from "@/lib/toast";

/**
 * Component that watches for Supabase Auth errors in the URL.
 * Supabase handles errors via query params or hash fragments.
 */
function AuthErrorWatcherInner() {
  const searchParameters = useSearchParams();
  const t = useTranslations("Auth.errorWatcher");
  const tErrors = useTranslations("Auth.errors");

  useEffect(() => {
    // 1. Check query parameters (standard error redirects)
    const error = searchParameters.get("error");

    if (error) {
      // Set by the auth callback when the code cannot be exchanged: most often a link opened in
      // another browser (or a mail app's built-in one), which lacks the PKCE verifier.
      toast.error(t("authError"), {
        description:
          error === "AuthCodeError"
            ? t("linkNotExchanged")
            : tErrors(authErrorKey(searchParameters.get("error_code"))),
      });
      return;
    }

    // 2. Check hash fragment (OAuth errors)
    if (globalThis.location.hash) {
      const hashParameters = new URLSearchParams(
        globalThis.location.hash.slice(1),
      );
      const hashError = hashParameters.get("error");

      if (hashError) {
        toast.error(t("authError"), {
          description: tErrors(authErrorKey(hashParameters.get("error_code"))),
        });

        // Clear hash
        globalThis.history.replaceState(
          null,
          "",
          globalThis.location.pathname + globalThis.location.search,
        );
      }
    }
  }, [searchParameters, t, tErrors]);

  return null;
}

/** Listens to Supabase auth state changes and surfaces error toasts for failed sign-ins. */
export function AuthErrorWatcher() {
  return (
    <Suspense fallback={null}>
      <AuthErrorWatcherInner />
    </Suspense>
  );
}
