"use client";

// eslint-disable-next-line no-restricted-imports -- url params: watches URL search params and hash for Supabase auth errors
import { Suspense, useEffect } from "react";

import { useSearchParams } from "next/navigation";

import { useTranslations } from "next-intl";
import { authErrorKey } from "@/lib/auth/auth-error-key";
import { toast } from "@/lib/toast";

/** Query parameters of an auth error redirect, removed once the message is shown. */
const ERROR_PARAMETERS = ["error", "error_code", "error_description"];

/**
 * Component that watches for Supabase Auth errors in the URL.
 * Supabase handles errors via query params or hash fragments.
 */
function AuthErrorWatcherInner() {
  const searchParameters = useSearchParams();
  const t = useTranslations("Auth.errorWatcher");
  const tErrors = useTranslations("Auth.errors");

  useEffect(() => {
    // The hash (OAuth and e-mail link errors) carries the provider's reason. The query holds the
    // callback's redirect: AuthCodeError means the code could not be exchanged, most often a link
    // opened in another browser (or a mail app's built-in one) without the PKCE verifier.
    const hashParameters = new URLSearchParams(
      globalThis.location.hash.slice(1),
    );
    const hashCode = authErrorKey(hashParameters.get("error_code"));
    const error = searchParameters.get("error");
    if (!hashParameters.get("error") && !error) return;

    const description =
      hashCode !== "unknown" || !error
        ? tErrors(hashCode)
        : error === "AuthCodeError"
          ? t("linkNotExchanged")
          : tErrors(authErrorKey(searchParameters.get("error_code")));
    toast.error(t("authError"), { description });

    // Shown once: without the error the effect, run again by the URL change, stays silent, and a
    // reload does not repeat the message.
    const query = new URLSearchParams(globalThis.location.search);
    for (const key of ERROR_PARAMETERS) query.delete(key);
    const search = query.size > 0 ? `?${query.toString()}` : "";
    globalThis.history.replaceState(
      null,
      "",
      globalThis.location.pathname + search,
    );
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
