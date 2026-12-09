import { type ReactNode, useRef, useState } from "react";

import dynamic from "next/dynamic";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type Control,
  type FieldPath,
  type FieldValues,
  type SubmitHandler,
  type UseFormReturn,
  useForm,
} from "react-hook-form";
import { toast } from "@/lib/toast";
import * as z from "zod";

import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { authErrorKey } from "@/lib/auth/auth-error-key";
import type { TurnstileErrorKind } from "@/lib/auth/turnstile-error";
import { publicEnv } from "@/lib/public-env";
import { cn } from "@/lib/utils";

import { CaptchaLoader } from "./captcha-loader";
import { GoogleAuthButton } from "./google-auth-button";

/** Turnstile widget, loaded on demand so its script stays out of the first form bundle. */
const Captcha = dynamic(
  async () => import("./captcha").then((m) => m.Captcha),
  {
    loading: () => (
      <div className="py-2">
        <CaptchaLoader />
      </div>
    ),
    ssr: false,
  },
);

/** Failures after which the widget cannot work on this page: only the advice is shown. */
const WIDGET_GONE: ReadonlySet<TurnstileErrorKind> = new Set([
  "blocked",
  "unsupported",
]);

/**
 * Turnstile state of an auth form. `widget` is the widget, or null without a site key (local
 * setups without captcha: the request then goes without a token). `isMissing` is true while a
 * required token has not arrived. A token works once, so `reset` clears it and mounts a new widget.
 * A failed check shows its reason under the widget; when the widget cannot work at all (script
 * blocked, browser unsupported), the reason takes its place.
 */
export function useCaptcha() {
  const t = useTranslations("Auth.captchaErrors");
  const [token, setToken] = useState<string | null>(null);
  const [failure, setFailure] = useState<TurnstileErrorKind | null>(null);
  const [attempt, setAttempt] = useState(0);
  const hasCaptcha = Boolean(publicEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  const reason = failure ? (
    <p className="text-sm text-destructive-text" role="alert">
      {t(failure)}
    </p>
  ) : null;

  return {
    isMissing: hasCaptcha && token === null,
    reset: () => {
      setToken(null);
      setFailure(null);
      setAttempt((count) => count + 1);
    },
    token,
    widget: hasCaptcha ? (
      failure && WIDGET_GONE.has(failure) ? (
        reason
      ) : (
        <>
          <Captcha
            key={attempt}
            onExpire={() => setToken(null)}
            onFail={(kind) => {
              setToken(null);
              setFailure(kind);
            }}
            onVerify={(value) => {
              setToken(value);
              setFailure(null);
            }}
          />
          {reason}
        </>
      )
    ) : null,
  };
}

type AuthCardProperties = {
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly description?: string | undefined;
  readonly title?: string | undefined;
};

/** Card with the heading shared by the sign-in, registration and password forms; no heading without a title. */
export function AuthCard({
  children,
  className,
  description,
  title,
}: AuthCardProperties) {
  return (
    <div
      className={cn(
        "w-full max-w-md space-y-6 rounded-lg border bg-card p-6 shadow-sm",
        className,
      )}
    >
      {title ? (
        <div className="space-y-2 text-center">
          <h1 className="font-[family-name:var(--font-playfair)] text-2xl font-bold">
            {title}
          </h1>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
      ) : null}
      {children}
    </div>
  );
}

/**
 * Google sign-in button above an "or" divider that leads to the email form.
 * @param props - Component properties.
 * @param props.nextPath - Same-site path to open after the Google sign-in.
 */
export function GoogleSignIn({
  nextPath,
}: {
  readonly nextPath?: string | undefined;
}) {
  const tCommon = useTranslations("Auth.common");
  return (
    <div className="grid gap-6">
      <GoogleAuthButton nextPath={nextPath} />

      {/* Lines on both sides instead of a label painted over one line: no background to match,
          so it reads the same on a card and inside a dialog. */}
      <div className="flex items-center gap-2 text-xs text-muted-foreground uppercase">
        <span className="h-px flex-1 bg-border" />
        {tCommon("or")}
        <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}

/** Form provider and `<form>` element wired to a react-hook-form instance. */
export function AuthForm<TValues extends FieldValues>({
  children,
  form,
  onSubmit,
}: {
  readonly children: ReactNode;
  readonly form: UseFormReturn<TValues>;
  readonly onSubmit: SubmitHandler<TValues>;
}) {
  return (
    <Form {...form}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={form.handleSubmit(onSubmit)}
      >
        {children}
      </form>
    </Form>
  );
}

type TextFieldProperties<TValues extends FieldValues> = {
  /** Hint for password managers and browser autofill. */
  readonly autoComplete: "current-password" | "email" | "new-password";
  readonly control: Control<TValues>;
  readonly label: string;
  /** Rendered next to the label, such as a "forgot password" link. */
  readonly labelAction?: ReactNode;
  readonly name: FieldPath<TValues>;
  readonly placeholder?: string;
  readonly type?: "email" | "password" | "text";
};

/** Labelled input bound to a react-hook-form field, with its validation message. */
export function TextField<TValues extends FieldValues>({
  autoComplete,
  control,
  label,
  labelAction,
  name,
  placeholder,
  type = "text",
}: TextFieldProperties<TValues>) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          {labelAction === undefined ? (
            <FormLabel>{label}</FormLabel>
          ) : (
            <div className="flex items-center justify-between">
              <FormLabel>{label}</FormLabel>
              {labelAction}
            </div>
          )}
          <FormControl>
            <Input
              autoComplete={autoComplete}
              placeholder={placeholder}
              type={type}
              {...field}
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

/** Full-width submit button with a spinner while the request runs. */
export function SubmitButton({
  children,
  isLoading,
}: {
  readonly children: ReactNode;
  readonly isLoading: boolean;
}) {
  return (
    <Button className="w-full" disabled={isLoading} type="submit">
      {isLoading ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
      {children}
    </Button>
  );
}

/** Centered link-styled button that switches to another auth screen. */
export function SwitchScreenLink({
  label,
  onClick,
  prompt,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly prompt?: string;
}) {
  return (
    <div className="text-center text-sm">
      {prompt === undefined ? null : `${prompt} `}
      <button
        className="underline hover:text-primary"
        onClick={onClick}
        type="button"
      >
        {label}
      </button>
    </div>
  );
}

/**
 * Loading state and error handling around an auth request: `isLoading` is true while it runs,
 * and an exception shows `unexpectedErrorTitle` as a toast. A submit that arrives while a request
 * runs is dropped: the disabled button only takes effect after a render, so a double tap could
 * otherwise sign in twice and leave two sessions.
 */
export function useAuthSubmit() {
  const [isLoading, setIsLoading] = useState(false);
  const inFlight = useRef(false);

  async function submit(
    request: () => Promise<void>,
    unexpectedErrorTitle: string,
  ) {
    if (inFlight.current) return;
    inFlight.current = true;
    setIsLoading(true);
    try {
      await request();
    } catch (error) {
      toast.error(unexpectedErrorTitle);
      console.error(error);
    } finally {
      inFlight.current = false;
      setIsLoading(false);
    }
  }

  return { isLoading, submit };
}

type ProviderError = { readonly code?: string | undefined } | null;

/**
 * Returns a function that shows an error returned by the auth provider as a toast. The
 * description is the message of the error's code in the player's language, never the
 * provider's own English text.
 * @returns A function taking the toast title and the error from the provider call (null when it
 * succeeded); it returns whether there was an error to show.
 */
export function useShowProviderError() {
  const t = useTranslations("Auth.errors");
  return (title: string, error: ProviderError) => {
    if (error) toast.error(title, { description: t(authErrorKey(error.code)) });
    return error !== null;
  };
}

type EmailLinkTexts = {
  readonly captchaError: string;
  /** Title of a provider error and of an unexpected failure. */
  readonly error: string;
  readonly invalidEmail: string;
  readonly success: string;
  readonly successDescription: string;
};

/**
 * State of a screen that asks only for an e-mail address and sends a link to it (sign-up,
 * password reset): the address form, the captcha, and a submit that needs the captcha, sends,
 * clears the used token, then shows the provider error or the success toast.
 * @param options - Texts, the provider request, and what to do once the link is sent.
 * @param options.onSent - Called after the success toast.
 * @param options.send - Provider request that sends the link; gets the captcha token, if any.
 * @param options.texts - Messages of the screen.
 * @returns The form, the captcha, the loading state and the submit handler.
 */
export function useEmailLinkForm({
  onSent,
  send,
  texts,
}: {
  readonly onSent?: (() => void) | undefined;
  readonly send: (
    email: string,
    captcha: { captchaToken?: string },
  ) => Promise<{ error: ProviderError }>;
  readonly texts: EmailLinkTexts;
}) {
  const { isLoading, submit } = useAuthSubmit();
  const captcha = useCaptcha();
  const showProviderError = useShowProviderError();
  const form = useForm<{ email: string }>({
    defaultValues: { email: "" },
    resolver: zodResolver(
      z.object({ email: z.email({ message: texts.invalidEmail }) }),
    ),
  });

  async function onSubmit({ email }: { email: string }) {
    if (captcha.isMissing) {
      toast.error(texts.captchaError);
      return;
    }

    await submit(async () => {
      const { error } = await send(
        email,
        captcha.token ? { captchaToken: captcha.token } : {},
      );
      // A token works once: a second attempt after an error needs a new one.
      captcha.reset();

      if (showProviderError(texts.error, error)) return;

      toast.success(texts.success, { description: texts.successDescription });
      onSent?.();
    }, texts.error);
  }

  return { captcha, form, isLoading, onSubmit };
}

/**
 * Password rules shared by registration and password reset.
 * @param t - Translator of the `Auth.register` namespace, which holds the rule messages.
 */
export function strongPasswordSchema(
  t: ReturnType<typeof useTranslations<"Auth.register">>,
) {
  return z
    .string()
    .min(8, { message: t("passwordMinLength") })
    .regex(/[a-z]/, { message: t("passwordLowercase") })
    .regex(/[A-Z]/, { message: t("passwordUppercase") })
    .regex(/\d/, { message: t("passwordDigit") })
    .regex(/[^a-z0-9]/i, { message: t("passwordSpecial") });
}

/**
 * Whether the server accepts the password (not on the common password list); when it
 * does not, the password field of the form gets the error message.
 * Loaded on demand so the server action stays out of the first form bundle.
 * @param form - Form with a `password` field.
 * @param password - Password to check.
 * @param message - Error shown on the field for a common password.
 */
export async function acceptPassword<TValues extends FieldValues>(
  form: UseFormReturn<TValues>,
  password: string,
  message: string,
): Promise<boolean> {
  const { validatePasswordSafety } =
    await import("@/app/actions/security-actions");
  const { isSafe } = await validatePasswordSafety(password);
  if (!isSafe)
    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- every form using this helper has a "password" field, which the generic TValues cannot express
    form.setError("password" as FieldPath<TValues>, {
      message,
      type: "manual",
    });
  return isSafe;
}
