"use client";

import { useState } from "react";

import dynamic from "next/dynamic";

import {
  ACCOUNT_DELETION_QUERY_KEY,
  ACCOUNT_DELETION_QUERY_VALUE,
} from "@/lib/constants";
import { useMountEffect } from "@/lib/hooks/use-mount-effect";

import type { User } from "@supabase/supabase-js";

const SessionsModal = dynamic(
  async () =>
    import("@/components/auth/sessions-modal").then(
      (module_) => module_.SessionsModal,
    ),
  { ssr: false },
);

type SessionsDialogProperties = {
  readonly onClose: () => void;
  readonly open: boolean;
  readonly user: User;
};

/**
 * The sessions dialog of the header. When the page loads as Google's return in the account
 * deletion flow (`RESUME_ACCOUNT_DELETION_PATH`), it opens at the confirm step for a registered
 * player; the query is removed from the address, so a refresh does not reopen it.
 * @param props - Component properties.
 * @param props.onClose - Called when the dialog closes.
 * @param props.open - Whether the player opened the dialog.
 * @param props.user - The signed-in player.
 */
export function SessionsDialog({
  onClose,
  open,
  user,
}: SessionsDialogProperties) {
  const [isResuming, setIsResuming] = useState(false);

  useMountEffect(() => {
    const query = new URLSearchParams(globalThis.location.search);
    if (query.get(ACCOUNT_DELETION_QUERY_KEY) !== ACCOUNT_DELETION_QUERY_VALUE)
      return;
    query.delete(ACCOUNT_DELETION_QUERY_KEY);
    const search = query.size > 0 ? `?${query.toString()}` : "";
    globalThis.history.replaceState(
      null,
      "",
      globalThis.location.pathname + search,
    );
    setIsResuming(true);
  });

  return (
    <SessionsModal
      key={String(isResuming)}
      onClose={() => {
        setIsResuming(false);
        onClose();
      }}
      open={open || (isResuming && !user.is_anonymous)}
      resumeDeletion={isResuming}
      user={user}
    />
  );
}
