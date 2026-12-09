"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "@/lib/toast";
import * as z from "zod";

import { useRouter } from "@/i18n/routing";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

import {
  AuthCard,
  AuthForm,
  GoogleSignIn,
  SubmitButton,
  SwitchScreenLink,
  TextField,
  useAuthSubmit,
  useCaptcha,
  useShowProviderError,
} from "./auth-form-parts";

export type LoginFormProperties = {
  readonly className?: string;
  /** Inside another screen that has its own heading: no card, heading or sign-up link. */
  readonly embedded?: boolean;
  readonly nextPath?: string;
  readonly onForgotPasswordClick?: () => void;
  readonly onRegisterClick?: () => void;
  readonly onSuccess?: () => void;
};

/**
 * LoginForm component for user authentication.
 * Handles sign in with email and password.
 */
export function LoginForm({
  className,
  embedded = false,
  nextPath,
  onForgotPasswordClick,
  onRegisterClick,
  onSuccess,
}: LoginFormProperties) {
  const { isLoading, submit } = useAuthSubmit();
  const captcha = useCaptcha();
  const showProviderError = useShowProviderError();
  const router = useRouter();
  const supabase = createClient();
  const t = useTranslations("Auth.login");

  // jscpd:ignore-start -- each auth screen validates its own fields; the password rules are shared in strongPasswordSchema
  const loginSchema = z.object({
    email: z.email({ message: t("invalidEmail") }),
    password: z.string().min(1, { message: t("passwordRequired") }),
  });

  type LoginFormValues = z.infer<typeof loginSchema>;

  const form = useForm<LoginFormValues>({
    defaultValues: {
      email: "",
      password: "",
    },
    resolver: zodResolver(loginSchema),
  });
  // jscpd:ignore-end

  async function onSubmit(data: LoginFormValues) {
    if (captcha.isMissing) {
      toast.error(t("captchaError"));
      return;
    }

    await submit(async () => {
      const { error } = await supabase.auth.signInWithPassword({
        email: data.email,
        password: data.password,
        ...(captcha.token ? { options: { captchaToken: captcha.token } } : {}),
      });
      captcha.reset();

      if (showProviderError(t("failed"), error)) return;

      toast.success(t("success"));
      if (onSuccess) {
        onSuccess();
      } else {
        router.push("/");
      }
    }, t("error"));
  }

  // jscpd:ignore-start -- each auth screen has its own fields and texts; a shared shell would only pass them through
  return (
    <AuthCard
      className={cn(
        embedded && "max-w-none border-0 bg-transparent p-0 shadow-none",
        className,
      )}
      description={embedded ? undefined : t("description")}
      title={embedded ? undefined : t("title")}
    >
      <GoogleSignIn nextPath={nextPath} />

      <AuthForm form={form} onSubmit={onSubmit}>
        <TextField
          autoComplete="email"
          control={form.control}
          label={t("emailLabel")}
          name="email"
          placeholder={t("emailPlaceholder")}
          type="email"
        />
        <TextField
          autoComplete="current-password"
          control={form.control}
          label={t("passwordLabel")}
          labelAction={
            <button
              className="text-sm underline hover:text-primary"
              onClick={
                onForgotPasswordClick ??
                (() => router.push("/auth/forgot-password"))
              }
              type="button"
            >
              {t("forgotPassword")}
            </button>
          }
          name="password"
          type="password"
        />
        {captcha.widget}
        <SubmitButton isLoading={isLoading}>{t("submit")}</SubmitButton>
      </AuthForm>

      {embedded ? null : (
        <SwitchScreenLink
          label={t("signUpLink")}
          onClick={onRegisterClick ?? (() => router.push("/auth/register"))}
          prompt={t("noAccount")}
        />
      )}
    </AuthCard>
  );
  // jscpd:ignore-end
}
