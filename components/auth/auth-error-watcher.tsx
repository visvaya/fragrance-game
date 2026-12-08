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
    // 1. The hash (OAuth and e-mail link errors) carries the provider's reason, so it wins over a
    // failed exchange the callback reported in the query for the same visit.
    const hashParameters = new URLSearchParams(
      globalThis.location.hash.slice(1),
    );
    if (hashParameters.get("error")) {
      toast.error(t("authError"), {
        description: tErrors(authErrorKey(hashParameters.get("error_code"))),
      });
      globalThis.history.replaceState(
        null,
        "",
        globalThis.location.pathname + globalThis.location.search,
      );
      return;
    }

    // 2. Query: the callback's redirect. AuthCodeError means the code could not be exchanged: most
    // often a link opened in another browser (or a mail app's built-in one), which lacks the PKCE
    // verifier.
    const error = searchParameters.get("error");
    if (error) {
      toast.error(t("authError"), {
        description:
          error === "AuthCodeError"
            ? t("linkNotExchanged")
            : tErrors(authErrorKey(searchParameters.get("error_code"))),
      });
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
