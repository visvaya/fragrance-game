"use client";

import { useState } from "react";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "@/lib/toast";
import * as z from "zod";

import { useRouter } from "@/i18n/routing";
import { useMountEffect } from "@/lib/hooks/use-mount-effect";
import { createClient } from "@/lib/supabase/client";

import {
  acceptPassword,
  AuthCard,
  AuthForm,
  strongPasswordSchema,
  SubmitButton,
  TextField,
  useAuthSubmit,
  useShowProviderError,
} from "./auth-form-parts";
import { PasswordStrength } from "./password-strength";

export type ResetPasswordFormProperties = {
  /** `set` after a sign-up link (the first password), `reset` after a recovery link. */
  readonly purpose?: "reset" | "set";
};

/**
 * Sets the password of the signed-in account: a new one after a recovery link, or the
 * first one after a sign-up link. The two differ only in their texts.
 */
export function ResetPasswordForm({
  purpose = "reset",
}: ResetPasswordFormProperties) {
  const { isLoading, submit } = useAuthSubmit();
  const showProviderError = useShowProviderError();
  const router = useRouter();
  const supabase = createClient();
  const t = useTranslations(
    purpose === "set" ? "Auth.setPassword" : "Auth.resetPassword",
  );
  const tRegister = useTranslations("Auth.register");

  // The account's address, so that a password manager saves the new password with a login.
  const [email, setEmail] = useState("");
  useMountEffect(() => {
    void (async () => {
      const { data } = await supabase.auth.getSession();
      const address = data.session?.user.email;
      if (address) setEmail(address);
    })();
  });

  // jscpd:ignore-start -- each auth screen validates its own fields; the password rules are shared in strongPasswordSchema
  const resetPasswordSchema = z
    .object({
      confirmPassword: z
        .string()
        .min(1, { message: tRegister("confirmPasswordRequired") }),
      password: strongPasswordSchema(tRegister),
    })
    .refine((data) => data.password === data.confirmPassword, {
      message: tRegister("passwordsDoNotMatch"),
      path: ["confirmPassword"],
    });

  type ResetPasswordFormValues = z.infer<typeof resetPasswordSchema>;

  const form = useForm<ResetPasswordFormValues>({
    defaultValues: {
      confirmPassword: "",
      password: "",
    },
    resolver: zodResolver(resetPasswordSchema),
  });
  // jscpd:ignore-end

  const onSubmit = async (data: ResetPasswordFormValues) =>
    submit(async () => {
      if (
        !(await acceptPassword(
          form,
          data.password,
          tRegister("passwordCommon"),
        ))
      )
        return;

      const { error } = await supabase.auth.updateUser({
        password: data.password,
      });

      if (showProviderError(t("error"), error)) return;

      toast.success(t("success"), {
        description: t("successDescription"),
      });
      router.push("/");
      router.refresh();
    }, t("error"));

  // jscpd:ignore-start -- each auth screen has its own fields and texts; a shared shell would only pass them through
  return (
    <AuthCard description={t("description")} title={t("title")}>
      <AuthForm form={form} onSubmit={onSubmit}>
        <input
          aria-hidden="true"
          autoComplete="username"
          className="sr-only"
          readOnly
          tabIndex={-1}
          value={email}
        />
        <TextField
          autoComplete="new-password"
          control={form.control}
          label={t("newPasswordLabel")}
          name="password"
          type="password"
        />

        <PasswordStrength password={form.watch("password")} />

        <TextField
          autoComplete="new-password"
          control={form.control}
          label={t("confirmPasswordLabel")}
          name="confirmPassword"
          type="password"
        />

        <SubmitButton isLoading={isLoading}>{t("submit")}</SubmitButton>
      </AuthForm>
    </AuthCard>
  );
  // jscpd:ignore-end
}
