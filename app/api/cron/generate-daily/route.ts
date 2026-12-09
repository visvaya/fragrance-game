import { revalidateTag } from "next/cache";
import { type NextRequest, NextResponse } from "next/server";

import * as Sentry from "@sentry/nextjs";
import { z } from "zod";

import { env } from "@/lib/env";
import type { ChallengeSnapshot } from "@/lib/game/challenge-snapshot";
import { createAdminClient } from "@/lib/supabase/server";

import type { TablesInsert } from "@/types/supabase";

/** One month of puzzles that repeat nothing from the last year. */
const LOW_STOCK_PUZZLES = 30;

/**
 * Vercel Cron Job: Generate Daily Challenge
 *
 * Schedule: 0 0 * * * (Daily at midnight UTC)
 *
 * Security: Requires Authorization header with CRON_SECRET
 *
 * Logic:
 * 1. Verify authorization
 * 2. Self-Healing: Check if TODAY's challenge exists. If not, generate it.
 * 3. Future-Proofing: Check if TOMORROW's challenge exists. If not, generate it.
 * @param request - Incoming cron call; must carry the CRON_SECRET bearer token.
 */
export async function GET(request: NextRequest): Promise<Response> {
  // 1. Security Check: Verify CRON_SECRET
  const authHeader = request.headers.get("authorization");
  const cronSecret = env.CRON_SECRET;

  if (authHeader !== `Bearer ${cronSecret}`) {
    console.error("[CRON] Unauthorized access attempt");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const adminSupabase = createAdminClient();
    // Check TODAY (Self-Healing) + TOMORROW (Standard) sequentially
    const now = new Date();
    const results = [
      await ensureChallenge(adminSupabase, utcDate(now, 0), now),
      await ensureChallenge(adminSupabase, utcDate(now, 1), now),
    ];
    // The newest count wins: tomorrow's pick, else today's.
    reportLowStock(
      results[1]?.unused_for_a_year ?? results[0]?.unused_for_a_year,
    );
    const frozenPuzzles = await freezeClosedPuzzleStats(adminSupabase);

    return NextResponse.json({
      frozenPuzzles,
      results,
      status: "success",
    });
  } catch (error) {
    // Caught errors never reach onRequestError, and tomorrow's puzzle is the only buffer: two
    // failed nights in a row leave a day without a puzzle.
    Sentry.captureException(error, { tags: { cron: "generate-daily" } });
    console.error("[CRON] Unexpected error:", error);
    return NextResponse.json(
      {
        details: error instanceof Error ? error.message : String(error),
        error: "Internal server error",
      },
      { status: 500 },
    );
  } finally {
    // Also after a failure: today's puzzle may be committed before tomorrow's step throws, and
    // the SSR loader caches a missing puzzle under this tag.
    revalidateTag("daily-challenge", {});
  }
}

/** The UTC date `days` days after `now`, as YYYY-MM-DD. */
function utcDate(now: Date, days: number): string {
  const date = new Date(now);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const seedHash = (now: Date): string => `auto-${now.getTime()}`;

/**
 * Freezes the statistics of every closed puzzle not frozen yet (`freeze_closed_puzzle_stats`), so a
 * later account deletion leaves them unchanged. A failure goes to Sentry without failing the run:
 * the puzzles come first, and the next night catches up. Returns how many puzzles were frozen, or
 * null after a failure.
 * @param supabase - Service client; the function is callable by service_role only.
 */
async function freezeClosedPuzzleStats(
  supabase: ReturnType<typeof createAdminClient>,
): Promise<number | null> {
  try {
    const { data, error } = await supabase.rpc("freeze_closed_puzzle_stats");
    if (error) {
      throw new Error(`Freezing puzzle statistics failed: ${error.message}`);
    }
    return z.number().int().nonnegative().parse(data);
  } catch (error) {
    Sentry.captureException(error, { tags: { cron: "generate-daily" } });
    return null;
  }
}

/** Warns Sentry when puzzles will soon repeat within a year; one issue, whatever the count. */
function reportLowStock(unusedForAYear: number | undefined): void {
  if (unusedForAYear === undefined || unusedForAYear >= LOW_STOCK_PUZZLES)
    return;
  Sentry.captureMessage("Few perfumes left that were not used for a year", {
    extra: { unused_for_a_year: unusedForAYear },
    fingerprint: ["generate-daily-low-stock"],
    level: "warning",
    tags: { cron: "generate-daily" },
  });
}

async function ensureChallenge(
  supabase: ReturnType<typeof createAdminClient>,
  dateString: string,
  now: Date,
) {
  // 1. Check if exists. A failed lookup must not read as "missing": the insert would then hit the
  // unique date or, worse, a later step would run on partial data.
  const queryResult1 = await supabase
    .from("daily_challenges")
    .select("id, challenge_number, perfume_id")
    .eq("challenge_date", dateString)
    .limit(1)
    .maybeSingle();
  const { data: existing, error: existingError } = queryResult1 as {
    data: { challenge_number: number; id: string; perfume_id: string } | null;
    error: { message: string } | null;
  };

  if (existingError) {
    throw new Error(
      `Challenge lookup failed for ${dateString}: ${existingError.message}`,
    );
  }
  if (existing) {
    return { date: dateString, id: existing.id, status: "exists" };
  }

  console.warn(`[CRON] Generating missing challenge for ${dateString}...`);

  // 2. Choose the perfume
  const selected = await choosePerfume(supabase, dateString);

  if (!selected) {
    throw new Error(`No eligible perfumes found for ${dateString}.`);
  }

  // 3. Get Next Challenge Number
  const queryResult4 = await supabase
    .from("daily_challenges")
    .select("challenge_number")
    .order("challenge_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { data: maxChallenge, error: maxError } = queryResult4 as {
    data: { challenge_number: number } | null;
    error: { message: string } | null;
  };
  // A failed read must not number the puzzle 1: the column is not unique.
  if (maxError) {
    throw new Error(`Challenge number lookup failed: ${maxError.message}`);
  }

  const nextNumber = (maxChallenge?.challenge_number ?? 0) + 1;

  // 4. Insert & Validate
  const deadline = new Date(dateString);
  deadline.setUTCHours(23, 59, 59, 999);

  const newChallengePayload = {
    challenge_date: dateString,
    challenge_number: nextNumber,
    grace_deadline_at_utc: deadline.toISOString(),
    mode: "standard",
    perfume_id: selected.perfume_id,
    seed_hash: seedHash(now),
    // The difficulty the puzzle is published with, so a later catalogue import cannot rescore it.
    snapshot_metadata: {
      xsolve: selected.xsolve_score,
    } satisfies ChallengeSnapshot,
  } satisfies TablesInsert<"daily_challenges">;

  const queryResult5 = await supabase
    .from("daily_challenges")
    .insert(newChallengePayload)
    .select()
    .single();
  const { data: newChallenge, error: insertError } = queryResult5 as {
    data: { id: string } | null;
    error: { message: string } | null;
  };

  if (insertError || !newChallenge) {
    throw new Error(
      `Failed to insert challenge for ${dateString}: ${insertError?.message}`,
    );
  }

  console.warn(`[CRON] Created challenge #${nextNumber} for ${dateString}`);
  return {
    date: dateString,
    id: newChallenge.id,
    perfume_id: selected.perfume_id,
    status: "created",
    unused_for_a_year: selected.unused_for_a_year,
  };
}

const ChosenPerfume = z
  .object({
    perfume_id: z.string(),
    unused_for_a_year: z.number(),
    xsolve_score: z.number(),
  })
  .nullable();

/**
 * One of the eligible perfumes that rested longest (`choose_daily_perfume` in the database); null when
 * none is eligible. The choice runs in SQL because a PostgREST response stops at 1000 rows.
 */
async function choosePerfume(
  supabase: ReturnType<typeof createAdminClient>,
  puzzleDate: string,
) {
  const result = (await supabase
    .rpc("choose_daily_perfume", {
      puzzle_date: z.iso.date().parse(puzzleDate),
    })
    .maybeSingle()) as { data: unknown; error: { message: string } | null };
  if (result.error) {
    throw new Error(`Perfume choice failed: ${result.error.message}`);
  }
  return ChosenPerfume.parse(result.data);
}
