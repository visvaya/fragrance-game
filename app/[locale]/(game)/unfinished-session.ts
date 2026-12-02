import "server-only";

import { getRequestUser } from "@/lib/supabase/request-user";
import { createAdminClient } from "@/lib/supabase/server";

/**
 * Tells whether the signed-in player left a game of this puzzle unfinished: a session that
 * is still active and has at least one move. It only reads, filtered by the player's id, so
 * opening an earlier puzzle never creates a session for it.
 * @param challengeId - The puzzle to check.
 * @returns False for a visitor without a session, a finished or untouched game, or a failed read.
 */
export async function hasUnfinishedSession(
  challengeId: string,
): Promise<boolean> {
  const { user } = await getRequestUser();
  if (!user) return false;
  const { data } = await createAdminClient()
    .from("game_sessions")
    .select("attempts_count, status")
    .eq("player_id", user.id)
    .eq("challenge_id", challengeId)
    .maybeSingle();
  return data?.status === "active" && (data.attempts_count ?? 0) > 0;
}
