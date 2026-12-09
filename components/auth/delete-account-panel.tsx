"use client";

import { useState } from "react";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "@/lib/toast";

import { deleteAccount } from "@/app/actions/account-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isDeleteConfirmation } from "@/lib/auth/delete-confirmation";
import { RESUME_ACCOUNT_DELETION_PATH } from "@/lib/constants";
import { createClient } from "@/lib/supabase/client";

import { LoginForm } from "./login-form";
import { reloadAfterSignOut } from "./signed-out-notice";

/** Where in the deletion flow the player is. */
export type DeleteStep = "confirm" | "signIn";

type DeleteAccountPanelProperties = {
  readonly email: string | undefined;
  readonly initialStep: DeleteStep;
  readonly onCancel: () => void;
};

/** Moves the keyboard and screen reader to the heading of a step that has just appeared. */
const focusOnMount = (node: HTMLElement | null) => {
  node?.focus();
};

/**
 * The account deletion flow of the sessions dialog: sign in again (a recent sign-in is
 * required), then type the confirmation word. A deleted account signs the player out here.
 * @param props - Component properties.
 * @param props.email - E-mail of the account that will be deleted.
 * @param props.initialStep - Step to start at; "confirm" when the player is back from Google.
 * @param props.onCancel - Leaves the flow, back to the session list.
 */
export function DeleteAccountPanel({
  email,
  initialStep,
  onCancel,
}: DeleteAccountPanelProperties) {
  const t = useTranslations("DeleteAccount");
  const [step, setStep] = useState<DeleteStep>(initialStep);
  const [typed, setTyped] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);

  const handleSubmit = async (event: React.SyntheticEvent) => {
    event.preventDefault();
    setIsDeleting(true);
    // A throw (the rate limit, a network failure) is a failed deletion; the sign-out below is not.
    const result = await deleteAccount(typed).catch(
      (): Awaited<ReturnType<typeof deleteAccount>> => ({
        error: "failed",
        ok: false,
      }),
    );
    if (result.ok) {
      reloadAfterSignOut(
        await createClient().auth.signOut({ scope: "local" }),
        "accountDeleted",
      );
      return;
    }
    const needsSignIn =
      result.error === "reauth" || result.error === "unauthenticated";
    toast.error(t(needsSignIn ? "reauthNeeded" : "failed"));
    if (needsSignIn) setStep("signIn");
    setIsDeleting(false);
  };

  if (step === "signIn") {
    return (
      <div className="space-y-4 pt-1">
        <h2
          className="text-lg font-semibold outline-none"
          ref={focusOnMount}
          tabIndex={-1}
        >
          {t("signInTitle")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("signInDescription")}
        </p>
        {/* No card of its own inside the dialog: no border, padding or width cap, and its
            heading (the card's first child) hidden, since this step has its own. */}
        <LoginForm
          className="max-w-none border-0 bg-transparent p-0 shadow-none [&>div:first-child]:hidden"
          nextPath={RESUME_ACCOUNT_DELETION_PATH}
          onSuccess={() => setStep("confirm")}
        />
        <Button onClick={onCancel} size="sm" variant="outline">
          {t("cancel")}
        </Button>
      </div>
    );
  }

  return (
    <form className="space-y-4 pt-1" onSubmit={handleSubmit}>
      <h2
        className="text-lg font-semibold outline-none"
        ref={focusOnMount}
        tabIndex={-1}
      >
        {t("confirmTitle")}
      </h2>
      <p className="text-sm font-medium wrap-anywhere">
        {t("account", { email: email ?? "" })}
      </p>
      <p className="text-sm text-muted-foreground">{t("warning")}</p>
      <div className="space-y-2">
        <Label htmlFor="delete-account-confirmation">{t("inputLabel")}</Label>
        <Input
          autoCapitalize="none"
          autoComplete="off"
          id="delete-account-confirmation"
          onChange={(event) => setTyped(event.target.value)}
          spellCheck={false}
          value={typed}
        />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel} type="button" variant="outline">
          {t("cancel")}
        </Button>
        <Button
          disabled={!isDeleteConfirmation(typed) || isDeleting}
          type="submit"
          variant="destructive"
        >
          {isDeleting && <Loader2 className="size-4 animate-spin" />}
          {t("submit")}
        </Button>
      </div>
    </form>
  );
}
