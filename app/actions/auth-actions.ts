"use server";

import { revalidatePath } from "next/cache";

import * as Sentry from "@sentry/nextjs";
import { z } from "zod";

import { MAX_LISTED_SESSIONS } from "@/lib/constants";
import { checkRateLimit } from "@/lib/redis";
import { createAdminClient } from "@/lib/supabase/server";
import { getRequestUser } from "@/lib/supabase/request-user";

import type { Json } from "@/types/supabase";

/**
 * Revokes all sessions for the current authenticated user.
 * This requires the SERVICE_ROLE key permissions if using admin.signOut(uid),
 * but for the current user we can just use regular signOut with global scope if supported,
 * or we might need elevated privileges if we want to be 100% sure we kill all tokens.
/**
 * Revokes all sessions for user.
 */
export async function revokeAllSessions(): Promise<
  { error: string } | { success: true }
> {
  const { error: userError, supabase, user } = await getRequestUser();

  if (userError || !user) {
    return { error: "Not authenticated" };
  }

  await checkRateLimit("revokeAllSessions", user.id);
  const { error } = await supabase.auth.signOut({ scope: "global" });
  if (error) return { error: error.message };
  revalidatePath("/");
  return { success: true };
}

/**
 * Fetches active sessions for the user. `is_current` marks the session of this request, found by
 * the session id in its access token rather than by the device's user agent, which any client
 * can copy.
 */
export async function getSessions(): Promise<
  {
    created_at: string | null;
    device_info: Json | null;
    id: string;
    ip_address: unknown;
    is_current: boolean;
    last_active_at: string | null;
    revoked_at: string | null;
    user_id: string;
  }[]
> {
  const { supabase, user } = await getRequestUser();

  if (!user) {
    return [];
  }

  await checkRateLimit("getSessions", user.id);

  // The server client bypasses RLS: the user_id filter keeps the list to the caller's sessions.
  const { data: sessions } = await createAdminClient()
    .from("user_sessions")
    .select(
      "id, created_at, last_active_at, device_info, ip_address, revoked_at, user_id, session_token_hash",
    )
    .eq("user_id", user.id)
    .is("revoked_at", null)
    .order("last_active_at", { ascending: false })
    .limit(MAX_LISTED_SESSIONS);
  const { data: token } = await supabase.auth.getClaims();
  const currentSessionId = token?.claims.session_id;

  return (sessions ?? []).map(({ session_token_hash, ...session }) => ({
    ...session,
    is_current:
      currentSessionId !== undefined && session_token_hash === currentSessionId,
  }));
}

/**
 * Revokes a specific session by ID.
 */
export async function revokeSession(
  sessionId: string,
): Promise<{ error: string; success: false } | { success: true }> {
  z.uuid().parse(sessionId);
  const { user: currentUser } = await getRequestUser();
  const adminSupabase = createAdminClient();

  if (!currentUser) {
    return { error: "Unauthorized", success: false };
  }

  await checkRateLimit("revokeSession", currentUser.id);

  // 1. Get the auth session ID (stored in session_token_hash)
  // Verify ownership: session must belong to current user
  const { data: sessionData, error: fetchError } = await adminSupabase
    .from("user_sessions")
    .select("session_token_hash")
    .eq("id", sessionId)
    .eq("user_id", currentUser.id)
    .single();

  if (fetchError) {
    Sentry.captureException(new Error("Revoke: Session not found"), {
      extra: { sessionId },
    });
    return { error: "Session not found", success: false };
  }

  // 2. Delete from auth.sessions using RPC function (security definer)
  // This bypasses the need for restricted schema access from the client
  const { error } = await adminSupabase.rpc("delete_auth_session", {
    session_id: String(sessionData.session_token_hash),
  });

  if (error) {
    Sentry.captureException(new Error("Revoke failed (RPC)"), {
      extra: { rpcError: error.message },
    });
    // No fallback that only marks the row revoked: the auth session would stay valid while the
    // row disappears from the list, so the player could not see it or retry.
    return { error: error.message, success: false };
  }

  revalidatePath("/");
  revalidatePath("/[locale]/auth/sessions", "page");
  return { success: true };
}
