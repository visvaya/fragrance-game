"use client";

import { useTranslations } from "next-intl";

import { useRouter } from "@/i18n/routing";
import { createClient } from "@/lib/supabase/client";

import {
  AuthCard,
  AuthForm,
  GoogleSignIn,
  SubmitButton,
  SwitchScreenLink,
  TextField,
  useEmailLinkForm,
} from "./auth-form-parts";

export type RegisterFormProperties = {
  readonly className?: string;
  readonly onLoginClick?: () => void;
  readonly onSuccess?: () => void;
};

/**
 * RegisterForm component for new user registration.
 * Asks only for the address: the e-mail link proves it, and the password is set on the
 * page the link opens, in the confirmed session. A password sent before the address is
 * proven could belong to someone else who registered the address first.
 */
export function RegisterForm({
  className,
  onLoginClick,
  onSuccess,
}: RegisterFormProperties) {
  const router = useRouter();
  const supabase = createClient();
  const t = useTranslations("Auth.register");
  const { captcha, form, isLoading, onSubmit } = useEmailLinkForm({
    // Nobody has a password yet: the player goes back to the game and opens the mail.
    onSent: onSuccess ?? (() => router.push("/")),
    send: async (email, captchaOptions) =>
      supabase.auth.signInWithOtp({
        email,
        options: {
          ...captchaOptions,
          emailRedirectTo: `${globalThis.location.origin}/api/auth/callback?next=/auth/set-password`,
          shouldCreateUser: true,
        },
      }),
    texts: {
      captchaError: t("captchaError"),
      error: t("unexpectedError"),
      invalidEmail: t("invalidEmail"),
      success: t("success"),
      successDescription: t("successDescription"),
    },
  });

  // jscpd:ignore-start -- each auth screen has its own fields and texts; a shared shell would only pass them through
  return (
    <AuthCard
      className={className}
      description={t("description")}
      title={t("title")}
    >
      <GoogleSignIn />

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
        label={t("signInLink")}
        onClick={onLoginClick ?? (() => router.push("/auth/login"))}
        prompt={t("hasAccount")}
      />
    </AuthCard>
  );
  // jscpd:ignore-end
}
