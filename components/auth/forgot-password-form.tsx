"use client";

import { useTranslations } from "next-intl";

import { useRouter } from "@/i18n/routing";
import { createClient } from "@/lib/supabase/client";

import {
  AuthCard,
  AuthForm,
  SubmitButton,
  SwitchScreenLink,
  TextField,
  useEmailLinkForm,
} from "./auth-form-parts";

export type ForgotPasswordFormProperties = {
  readonly className?: string;
  readonly onLoginClick?: () => void;
};

/** Form for requesting a password-reset email via Supabase. */
export function ForgotPasswordForm({
  onLoginClick,
}: ForgotPasswordFormProperties) {
  const router = useRouter();
  const supabase = createClient();
  const t = useTranslations("Auth.forgotPassword");
  const { captcha, form, isLoading, onSubmit } = useEmailLinkForm({
    send: async (email, captchaOptions) =>
      supabase.auth.resetPasswordForEmail(email, {
        ...captchaOptions,
        redirectTo: `${globalThis.location.origin}/api/auth/callback?next=/auth/reset-password`,
      }),
    texts: {
      captchaError: t("captchaError"),
      error: t("error"),
      invalidEmail: t("invalidEmail"),
      success: t("success"),
      successDescription: t("successDescription"),
    },
  });

  // jscpd:ignore-start -- each auth screen has its own fields and texts; a shared shell would only pass them through
  return (
    <AuthCard description={t("description")} title={t("title")}>
      <AuthForm form={form} onSubmit={onSubmit}>
        <TextField
          autoComplete="email"
          control={form.control}
          label={t("emailLabel")}
          name="email"
          placeholder={t("emailPlaceholder")}
          type="email"
        />
        {captcha.widget}
        <SubmitButton isLoading={isLoading}>{t("submit")}</SubmitButton>
      </AuthForm>

      <SwitchScreenLink
        label={t("backToLogin")}
        onClick={onLoginClick ?? (() => router.push("/auth/login"))}
      />
    </AuthCard>
  );
  // jscpd:ignore-end
}
