// @vitest-environment node
// Node, not jsdom: createAdminClient reads server-side env vars that the browser context blocks.
/**
 * Concurrent writes of one player's game session on a real database: two parallel starts, two
 * parallel moves from the same state and two parallel finishes of one session. The mocked unit tests cannot show what Postgres and
 * PostgREST do when two requests race, so these run on a local stack only (they create and delete
 * a user): `VITEST_INTEGRATION=true` and a database on localhost.
 */
import { afterAll, beforeAll, expect, it } from "vitest";

import { createAdminClient } from "@/lib/supabase/server";

import {
  finishGameSession,
  insertGameSession,
  isNoRowMatched,
  isUniqueViolation,
  updateGameSession,
} from "../session-writes";

import {
  anyChallengeId,
  createRegisteredUser,
  deleteUsers,
  describeOnLocalStack,
} from "./local-stack";

describeOnLocalStack("game session writes under concurrency", () => {
  const admin = createAdminClient();
  let playerId = "";
  let challengeId = "";

  beforeAll(async () => {
    playerId = await createRegisteredUser();
    challengeId = await anyChallengeId();
  });

  afterAll(async () => {
    if (playerId) await deleteUsers([playerId]);
  });

  const newSession = (nonce: string) => ({
    attempts_count: 0,
    challenge_id: challengeId,
    guesses: [],
    last_guess: null,
    last_nonce: nonce,
    start_time: new Date().toISOString(),
    status: "active",
  });

  it("creates one session when two starts race, the other sees the unique violation", async () => {
    const results = await Promise.all([
      insertGameSession(playerId, newSession("nonce-a")),
      insertGameSession(playerId, newSession("nonce-b")),
    ]);

    expect(results.filter((r) => r.error === null)).toHaveLength(1);
    expect(results.filter((r) => isUniqueViolation(r.error))).toHaveLength(1);
    const { count } = await admin
      .from("game_sessions")
      .select("id", { count: "exact", head: true })
      .eq("player_id", playerId);
    expect(count).toBe(1);
  });

  it("applies one of two moves made from the same state, the other sees no matching row", async () => {
    const { data: session } = await admin
      .from("game_sessions")
      .select("id, last_nonce")
      .eq("player_id", playerId)
      .limit(1)
      .single();
    if (!session?.last_nonce)
      throw new Error("The session from the previous test is missing");
    const target = {
      expectedNonce: session.last_nonce,
      playerId,
      sessionId: session.id,
    };

    const results = await Promise.all(
      ["move-1", "move-2"].map(async (nonce) =>
        updateGameSession(target, { attempts_count: 1, last_nonce: nonce }),
      ),
    );

    const applied = results.filter((r) => r.error === null);
    expect(applied).toHaveLength(1);
    expect(results.filter((r) => isNoRowMatched(r.error))).toHaveLength(1);
    const { data: stored } = await admin
      .from("game_sessions")
      .select("attempts_count, last_nonce")
      .eq("id", session.id)
      .limit(1)
      .single();
    expect(stored).toEqual({
      attempts_count: 1,
      last_nonce: applied[0]?.data?.last_nonce,
    });
  });

  it("stores one result when two finishes of the same session race", async () => {
    const { data: session } = await admin
      .from("game_sessions")
      .select("id, last_nonce")
      .eq("player_id", playerId)
      .limit(1)
      .single();
    if (!session?.last_nonce)
      throw new Error("The session from the first test is missing");
    const target = {
      expectedNonce: session.last_nonce,
      playerId,
      sessionId: session.id,
    };
    const result = {
      attempts: 2,
      challenge_id: challengeId,
      is_ranked: true,
      score: 700,
      score_raw: 700,
      scoring_version: 1,
      session_id: session.id,
      status: "won",
      time_seconds: 30,
    };

    const finishes = await Promise.all(
      ["finish-1", "finish-2"].map(async (newNonce) =>
        finishGameSession(
          target,
          { guesses: [], lastGuess: new Date().toISOString(), newNonce },
          result,
        ),
      ),
    );

    expect(finishes.filter((r) => r.error === null)).toHaveLength(1);
    expect(finishes.filter((r) => isNoRowMatched(r.error))).toHaveLength(1);

    const { count } = await admin
      .from("game_results")
      .select("id", { count: "exact", head: true })
      .eq("session_id", session.id);
    expect(count).toBe(1);
  });
});
