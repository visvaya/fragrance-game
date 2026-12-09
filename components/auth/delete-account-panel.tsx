"use client";

import { useState } from "react";

import { ArrowLeft, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "@/lib/toast";

import { deleteAccount } from "@/app/actions/account-actions";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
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
  readonly onBack: () => void;
  readonly onStepChange: (step: DeleteStep) => void;
  readonly step: DeleteStep;
};

/**
 * The account deletion flow of the sessions dialog: sign in again (a recent sign-in is
 * required), then type the confirmation word. A deleted account signs the player out here.
 * The dialog owns the step, since its title and description name it.
 * @param props - Component properties.
 * @param props.email - E-mail of the account that will be deleted.
 * @param props.onBack - Leaves the flow, back to the session list.
 * @param props.onStepChange - Moves the flow to another step.
 * @param props.step - The step shown; "confirm" when the player is back from Google.
 */
export function DeleteAccountPanel({
  email,
  onBack,
  onStepChange,
  step,
}: DeleteAccountPanelProperties) {
  const t = useTranslations("DeleteAccount");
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
    if (needsSignIn) onStepChange("signIn");
    setIsDeleting(false);
  };

  const backLink = (
    <Button
      className="-ml-2 h-auto px-2 py-1"
      onClick={onBack}
      size="sm"
      type="button"
      variant="link"
    >
      <ArrowLeft className="size-4" />
      {t("back")}
    </Button>
  );

  if (step === "signIn") {
    return (
      <div className="space-y-4">
        {backLink}
        <LoginForm
          embedded
          nextPath={RESUME_ACCOUNT_DELETION_PATH}
          onSuccess={() => onStepChange("confirm")}
        />
      </div>
    );
  }

  return (
    <form className="space-y-4" onSubmit={handleSubmit}>
      {backLink}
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
      <DialogFooter>
        <Button onClick={onBack} type="button" variant="outline">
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
      </DialogFooter>
    </form>
  );
}
