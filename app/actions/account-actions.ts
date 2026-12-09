"use server";

import { revalidatePath } from "next/cache";

import * as Sentry from "@sentry/nextjs";
import * as z from "zod";

import { deleteAnalyticsPerson } from "@/lib/analytics-server";
import { isDeleteConfirmation } from "@/lib/auth/delete-confirmation";
import { isRecentSignIn } from "@/lib/auth/recent-sign-in";
import { RECENT_SIGN_IN_MAX_AGE_MS } from "@/lib/constants";
import { checkRateLimit } from "@/lib/redis";
import { getRequestUser } from "@/lib/supabase/request-user";
import { createAdminClient } from "@/lib/supabase/server";

/** Whether the auth server answers that the user does not exist (not merely an error). */
async function isGone(
  admin: ReturnType<typeof createAdminClient>["auth"]["admin"],
  userId: string,
): Promise<boolean> {
  const { error } = await admin.getUserById(userId);
  return error?.status === 404;
}

/** The word the player typed to confirm; anything else is refused. */
const confirmationSchema = z.string().refine(isDeleteConfirmation);

/**
 * Deletes the signed-in player's account for good. The auth user is removed and the database
 * cascades to the player's sessions, results and streaks; the analytics person follows after
 * the response. Needs the confirmation word and a sign-in from the last few minutes.
 * @param confirmation - What the player typed to confirm; `usuń` or `delete`.
 * @returns `{ ok: true }`, or why nothing was deleted.
 */
export async function deleteAccount(confirmation: unknown): Promise<
  | {
      error: "confirmation" | "failed" | "reauth" | "unauthenticated";
      ok: false;
    }
  | { ok: true }
> {
  if (!confirmationSchema.safeParse(confirmation).success) {
    return { error: "confirmation", ok: false };
  }

  const { supabase, user } = await getRequestUser();
  if (!user || user.is_anonymous) {
    return { error: "unauthenticated", ok: false };
  }

  await checkRateLimit("deleteAccount", user.id);

  const { data } = await supabase.auth.getClaims();
  if (
    !isRecentSignIn(data?.claims.amr, Date.now(), RECENT_SIGN_IN_MAX_AGE_MS)
  ) {
    return { error: "reauth", ok: false };
  }

  // Hard delete: nothing of the player is kept.
  const admin = createAdminClient().auth.admin;
  const { error } = await admin.deleteUser(user.id);
  // A lost response can hide a deletion that happened; a retry would then find no player, so
  // the account counts as deleted when the auth server no longer knows it.
  if (error && !(await isGone(admin, user.id))) {
    Sentry.captureException(new Error("Account deletion failed"), {
      extra: { code: error.code, status: error.status },
    });
    return { error: "failed", ok: false };
  }

  deleteAnalyticsPerson(user.id);
  revalidatePath("/");
  return { ok: true };
}
