"use client";

// eslint-disable-next-line no-restricted-imports -- data fetch: fetches user sessions when modal opens
import { useEffect, useState } from "react";

import dynamic from "next/dynamic";

import { formatDistanceToNow } from "date-fns";
import { Laptop, Phone, Globe, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "@/lib/toast";

import {
  getSessions,
  revokeSession,
  revokeAllSessions,
} from "@/app/actions/auth-actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useDeviceLabel } from "@/components/auth/use-device-label";
import {
  isServerAgent,
  parseUserAgent,
  userAgentOf,
} from "@/lib/auth/user-agent";
import { getDateLocale } from "@/lib/i18n/date-fns";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";

import { reloadAfterSignOut } from "./signed-out-notice";

import type { DeleteStep } from "@/components/auth/delete-account-panel";
import type { Json } from "@/types/supabase";
import type { User } from "@supabase/supabase-js";

// Opened by few players, and it brings the whole sign-in form, so it stays out of this chunk.
const DeleteAccountPanel = dynamic(
  async () =>
    import("@/components/auth/delete-account-panel").then(
      (module_) => module_.DeleteAccountPanel,
    ),
  { ssr: false },
);

type Session = {
  created_at: string | null;
  device_info: Json | null;
  id: string;
  ip_address: unknown;
  is_current: boolean;
  last_active_at: string | null;
  revoked_at: string | null;
  user_id: string;
};

type SessionsModalProperties = {
  readonly onClose: () => void;
  readonly open: boolean;
  /** Opens the account deletion flow at its confirm step, for a player back from Google. */
  readonly resumeDeletion?: boolean;
  readonly user: User;
};

/**
 * Outlined red for the list's actions: they sign devices out or open the deletion flow, while a
 * filled red button stays reserved for the one irreversible step, deleting the account for good.
 */
const QUIET_DESTRUCTIVE =
  "border-destructive/40 text-destructive-text hover:bg-destructive/10 hover:text-destructive-text dark:border-destructive/50";

/** Moves the keyboard and screen reader to an element that has just appeared. */
const focusOnMount = (node: HTMLElement | null) => {
  node?.focus();
};

/** Phone icon for mobile and tablet user agents, laptop icon otherwise. */
const getDeviceIcon = (deviceInfo: Json | null) => {
  const userAgent = userAgentOf(deviceInfo);
  if (isServerAgent(userAgent)) {
    return <Laptop className="size-4" />;
  }
  if (parseUserAgent(userAgent).deviceType !== "desktop") {
    return <Phone className="size-4" />;
  }
  return <Laptop className="size-4" />;
};

/**
 * Modal listing all active sessions for the current user, with per-session revoke controls and
 * the way to delete the account. Read `resumeDeletion` only at mount: change the `key` to apply it.
 */
export function SessionsModal({
  onClose,
  open,
  resumeDeletion = false,
  user,
}: SessionsModalProperties) {
  const [state, setState] = useState<{
    isLoading: boolean;
    sessions: Session[];
  }>({
    isLoading: true,
    sessions: [],
  });

  const [revokingId, setRevokingId] = useState<string | null>(null);
  // Step of the account deletion flow shown instead of the session list; null outside it.
  const [deleteStep, setDeleteStep] = useState<DeleteStep | null>(
    resumeDeletion ? "confirm" : null,
  );
  // Set when the player leaves the deletion flow, so the button that opened it gets the focus back.
  const [isBackFromDeletion, setIsBackFromDeletion] = useState(false);
  const t = useTranslations("Sessions");
  const tDelete = useTranslations("DeleteAccount");
  const tLocale = useTranslations("Locale");
  const currentLocaleCode = tLocale("code");
  const deviceLabel = useDeviceLabel();

  // Don't fetch sessions for anonymous users as they are not tracked in user_sessions the same way
  // or should not be manageable
  const isAnonymous = user.is_anonymous;

  useEffect(() => {
    const fetchSessionsInternal = async () => {
      if (isAnonymous) {
        setState((previous) => ({
          ...previous,
          isLoading: false,
          sessions: [],
        }));
        return;
      }

      setState((previous) => ({ ...previous, isLoading: true }));
      try {
        const sessions: Session[] = await getSessions();
        setState({ isLoading: false, sessions });
      } catch (error) {
        console.error("Failed to fetch sessions", error);
        toast.error(t("fetchError"));
        setState((previous) => ({ ...previous, isLoading: false }));
        return;
      }
    };

    if (open) {
      void fetchSessionsInternal();
    }
  }, [open, isAnonymous, t]);

  const handleRevoke = async (sessionId: string) => {
    setRevokingId(sessionId);
    try {
      const result = await revokeSession(sessionId);
      if (result.success) {
        toast.success(t("revokeSuccess"));
        // Optimistically remove from list or refetch
        setState((previous) => ({
          ...previous,
          sessions: previous.sessions.filter((s) => s.id !== sessionId),
        }));
      } else {
        toast.error(t("revokeError"));
      }
      setRevokingId(null);
    } catch {
      toast.error(t("revokeError"));
      setRevokingId(null);
    }
  };

  const deleteSection = (
    <div className="mt-6 border-t pt-4">
      <Button
        className={QUIET_DESTRUCTIVE}
        onClick={() => setDeleteStep("signIn")}
        ref={isBackFromDeletion ? focusOnMount : undefined}
        size="sm"
        variant="outline"
      >
        {tDelete("openButton")}
      </Button>
    </div>
  );

  /**
   * Render internal content of the scroll area
   */
  const renderContent = () => {
    if (isAnonymous) {
      return (
        <div className="flex flex-col items-center justify-center gap-4 py-8 text-center text-muted-foreground">
          <p>{t("anonymousDescription")}</p>
          <Button onClick={onClose} variant="outline">
            {t("anonymousClose")}
          </Button>
        </div>
      );
    }

    if (deleteStep) {
      return (
        <DeleteAccountPanel
          email={user.email}
          onBack={() => {
            setIsBackFromDeletion(true);
            setDeleteStep(null);
          }}
          onStepChange={setDeleteStep}
          step={deleteStep}
        />
      );
    }

    if (state.isLoading) {
      return (
        <div className="flex justify-center py-8">
          <Loader2 className="size-8 animate-spin text-muted-foreground" />
        </div>
      );
    }

    if (state.sessions.length === 0) {
      return (
        <>
          <div className="py-8 text-center text-muted-foreground">
            {t("noSessions")}
          </div>
          {deleteSection}
        </>
      );
    }

    return (
      <div className="space-y-4 pt-1">
        <div className="mb-4 flex justify-end">
          <Button
            className={QUIET_DESTRUCTIVE}
            onClick={async () => {
              if (globalThis.confirm(t("revokeAllConfirm"))) {
                const supabase = createClient();
                await revokeAllSessions();
                reloadAfterSignOut(await supabase.auth.signOut());
              }
            }}
            size="sm"
            variant="outline"
          >
            {t("revokeAll")}
          </Button>
        </div>
        {state.sessions.map((session) => {
          const lastActiveAt = session.last_active_at
            ? new Date(session.last_active_at)
            : null;

          return (
            <div
              className="flex flex-col items-start justify-between gap-4 rounded-lg border bg-card p-3 shadow-sm sm:flex-row sm:items-center sm:p-4"
              key={session.id}
            >
              <div className="flex w-full items-start gap-4">
                <div className="h-fit shrink-0 rounded-full bg-muted p-2">
                  {getDeviceIcon(session.device_info)}
                </div>
                <div className="w-full min-w-0 space-y-1">
                  <p className="text-sm leading-none font-medium break-all sm:break-normal">
                    {deviceLabel(session.device_info)}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className="flex min-w-0 flex-wrap items-center gap-1 wrap-anywhere">
                      <Globe className="size-3" />
                      {String(session.ip_address)}
                      {session.is_current && (
                        <span className="ml-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs font-medium text-foreground">
                          {t("currentDevice")}
                        </span>
                      )}
                    </span>
                    <span>
                      {lastActiveAt
                        ? t("lastActive", {
                            time: formatDistanceToNow(lastActiveAt, {
                              addSuffix: true,
                              locale: getDateLocale(currentLocaleCode),
                            }),
                          })
                        : null}
                    </span>
                  </div>
                </div>
              </div>

              {!session.is_current && (
                <Button
                  className={cn(
                    QUIET_DESTRUCTIVE,
                    "mt-2 w-full shrink-0 sm:mt-0 sm:w-auto",
                  )}
                  disabled={!!revokingId}
                  onClick={async () => handleRevoke(session.id)}
                  size="sm"
                  variant="outline"
                >
                  {revokingId === session.id ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    t("revoke")
                  )}
                </Button>
              )}
            </div>
          );
        })}
        {deleteSection}
      </div>
    );
  };

  const stepDescriptions = {
    confirm: tDelete("confirmStep"),
    signIn: tDelete("signInStep"),
  } as const;
  const listDescription = isAnonymous
    ? t("anonymousHistory")
    : t("description");
  const description = deleteStep
    ? stepDescriptions[deleteStep]
    : listDescription;

  return (
    <Dialog
      onOpenChange={() => {
        setDeleteStep(null);
        setIsBackFromDeletion(false);
        onClose();
      }}
      open={open}
    >
      {/* Full width and less padding on phones: the sign-in step holds the Turnstile widget, a fixed
          300 px frame that a narrower body would cut off. */}
      <DialogContent className="max-w-none p-4 sm:max-w-[37.5rem] sm:p-6">
        <DialogHeader>
          <DialogTitle>
            {deleteStep ? tDelete("title") : t("title")}
          </DialogTitle>
          {/* During deletion the description names the step and takes the focus at each one, so a
              screen reader reads what to do; the key mounts it anew for that. */}
          <DialogDescription
            className="outline-none"
            key={deleteStep ?? "sessions"}
            ref={deleteStep ? focusOnMount : undefined}
            tabIndex={deleteStep ? -1 : undefined}
          >
            {description}
          </DialogDescription>
        </DialogHeader>

        {/* Spans the dialog's padding, so the scroll bar sits in it and the content keeps equal
            margins (and room for focus rings). `min-w-0` stops a fixed-width child from widening
            the dialog's grid column; the height leaves room for the header on a phone's visible
            screen. */}
        <ScrollArea
          className="-mx-4 max-h-[calc(100dvh-11rem)] min-w-0 sm:-mx-6 sm:max-h-[60vh]"
          type="auto"
        >
          <div className="px-4 sm:px-6">{renderContent()}</div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
