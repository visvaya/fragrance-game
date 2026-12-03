import "server-only";

import { challengeXsolve } from "@/lib/game/challenge-snapshot";
import type { ClueAnswer } from "@/lib/game/clue-reveal";
import {
  buildGuessHistory,
  getArrayName,
  guessedPerfumeIds,
  toClueAnswer,
  type GuessedPerfumeRow,
  type GuessHistoryItem,
  type StoredGuess,
} from "@/lib/game/guess-history";
import type { AnswerReveal } from "@/lib/game/move-results";
import { difficultyLevel } from "@/lib/game/scoring";
import { createAdminClient } from "@/lib/supabase/server";
import { z } from "zod";

/** Answer of a challenge: the clue source and the answer perfume. */
export type ChallengeAnswer = {
  clue: ClueAnswer;
  perfumeId: string;
};

/** Columns of the answer perfume that clues and scoring read. */
export type AnswerPerfumeRow = {
  base_notes: string[] | null;
  brands: { name: string } | null;
  gender: string | null;
  is_linear: boolean | null;
  main_accords: string[] | null;
  middle_notes: string[] | null;
  name: string;
  perfume_assets: { perfume_id: string } | null;
  perfumers: string[] | null;
  release_year: number | null;
  top_notes: string[] | null;
  xsolve_score: number | null;
};

/** Loads the answer of a challenge with the service-role client; null when missing. */
export async function fetchChallengeAnswer(
  challengeId: string,
): Promise<ChallengeAnswer | null> {
  const adminSupabase = createAdminClient();
  const { data: challenge } = await adminSupabase
    .from("daily_challenges")
    .select("perfume_id")
    .eq("id", challengeId)
    .limit(1)
    .single();
  if (!challenge) return null;

  const { data: perfume } = (await adminSupabase
    .from("perfumes")
    .select(
      "name, release_year, gender, is_linear, top_notes, middle_notes, base_notes, perfumers, brands(name), main_accords, perfume_assets(perfume_id)",
    )
    .eq("id", challenge.perfume_id)
    .limit(1)
    .single()) as { data: Omit<AnswerPerfumeRow, "xsolve_score"> | null };
  if (!perfume) return null;

  return {
    clue: toClueAnswer(perfume),
    perfumeId: challenge.perfume_id,
  };
}

const namedSchema = z.object({ name: z.string() });

/** The perfume row behind an answer label; the concentration join can come back as a list. */
const answerLabelRowSchema = z
  .object({
    concentrations: z.union([namedSchema, z.array(namedSchema)]).nullish(),
    name: z.string(),
    xsolve_score: z.number().nullable(),
  })
  .nullable();

/**
 * Name, concentration and difficulty level of the answer perfume, shown once a game is over.
 * @param perfumeId - The answer perfume.
 * @param snapshot - `snapshot_metadata` of the challenge, which holds the score it was published with.
 */
export async function fetchAnswerLabel(
  perfumeId: string,
  snapshot: unknown,
): Promise<AnswerReveal> {
  const { data } = await createAdminClient()
    .from("perfumes")
    .select("name, xsolve_score, concentrations(name)")
    .eq("id", perfumeId)
    .single();
  const perfume = answerLabelRowSchema.parse(data);
  const xsolve = perfume
    ? challengeXsolve(snapshot, perfume.xsolve_score)
    : null;
  return {
    answerConcentration: perfume
      ? getArrayName(perfume.concentrations ?? null)
      : undefined,
    answerDifficulty: xsolve == null ? undefined : difficultyLevel(xsolve),
    answerName: perfume?.name,
  };
}

async function loadGuessedPerfumes(
  ids: readonly string[],
): Promise<Map<string, GuessedPerfumeRow>> {
  if (ids.length === 0) return new Map();
  const { data: perfumes, error } = (await createAdminClient()
    .from("perfumes")
    .select(
      "id, name, brands(name), release_year, concentrations(name), gender, perfumers, top_notes, middle_notes, base_notes",
    )
    .in("id", ids)
    .limit(ids.length)) as {
    data: GuessedPerfumeRow[] | null;
    error: unknown;
  };
  // A failed read must not shorten the history: the client derives the game state from it.
  if (error) throw new Error("Guess history unavailable");
  return new Map((perfumes ?? []).map((p) => [p.id, p]));
}

/** Enriches stored guesses with guessed-perfume details; always returns feedback (computed for legacy rows). */
export async function enrichGuessHistory(
  rawGuesses: readonly StoredGuess[],
  answer: ClueAnswer,
): Promise<GuessHistoryItem[]> {
  if (rawGuesses.length === 0) return [];
  const perfumes = await loadGuessedPerfumes(guessedPerfumeIds(rawGuesses));
  return buildGuessHistory(rawGuesses, perfumes, answer);
}
