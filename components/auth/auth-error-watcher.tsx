"use client";

// eslint-disable-next-line no-restricted-imports -- url params: watches URL search params and hash for Supabase auth errors
import { Suspense, useEffect } from "react";

import { useSearchParams } from "next/navigation";

import { useTranslations } from "next-intl";
import { toast } from "@/lib/toast";

/**
 * Component that watches for Supabase Auth errors in the URL.
 * Supabase handles errors via query params or hash fragments.
 */
function AuthErrorWatcherInner() {
  const searchParameters = useSearchParams();
  const t = useTranslations("Auth.errorWatcher");

  useEffect(() => {
    // 1. Check query parameters (standard error redirects)
    const error = searchParameters.get("error");
    const description = searchParameters.get("error_description");

    if (error) {
      // Set by the auth callback when the code cannot be exchanged: most often a link opened in
      // another browser (or a mail app's built-in one), which lacks the PKCE verifier.
      const fallback =
        error === "AuthCodeError" ? t("linkNotExchanged") : t("unknownError");
      toast.error(t("authError"), { description: description || fallback });
      return;
    }

    // 2. Check hash fragment (OAuth errors)
    if (globalThis.location.hash) {
      const hashParameters = new URLSearchParams(
        globalThis.location.hash.slice(1),
      );
      const hashError = hashParameters.get("error");
      const hashDescription = hashParameters.get("error_description");

      if (hashError) {
        toast.error(t("authError"), {
          description:
            hashDescription?.replaceAll("+", " ") || t("unknownError"),
        });

        // Clear hash
        globalThis.history.replaceState(
          null,
          "",
          globalThis.location.pathname + globalThis.location.search,
        );
      }
    }
  }, [searchParameters, t]);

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
