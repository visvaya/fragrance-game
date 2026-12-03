import { getTranslations } from "next-intl/server";

import { ResetPasswordForm } from "@/components/auth/reset-password-form";

// jscpd:ignore-start -- each page names its own namespace and form; a shared helper would only pass them through
/**
 * Generates metadata for the page that sets the first password.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Auth.setPassword" });

  return {
    description: t("description"),
    title: t("title"),
  };
}

/**
 * Page opened by the sign-up link: the new account sets its first password here.
 */
export default function SetPasswordPage() {
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <ResetPasswordForm purpose="set" />
    </div>
  );
}
// jscpd:ignore-end
