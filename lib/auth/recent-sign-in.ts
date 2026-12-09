import * as z from "zod";

/** How far ahead of the server clock a sign-in timestamp may be before it is distrusted. */
const CLOCK_SKEW_MS = 60_000;

/** The `amr` claim of an access token: how the session was authenticated, most recent first. */
const amrSchema = z.array(
  z.object({ method: z.string(), timestamp: z.number() }),
);

/**
 * Whether the player signed in (not as a guest) within the last `maxAgeMs`, judged by the
 * most recent non-anonymous entry of the token's `amr` claim.
 * @param amr - The `amr` claim of the access token; anything malformed counts as not recent.
 * @param nowMs - The current time in milliseconds.
 * @param maxAgeMs - Longest accepted age of the sign-in.
 * @returns True when that sign-in is at most `maxAgeMs` old and not in the future.
 */
export function isRecentSignIn(
  amr: unknown,
  nowMs: number,
  maxAgeMs: number,
): boolean {
  const parsed = amrSchema.safeParse(amr);
  if (!parsed.success) return false;
  const signIn = parsed.data.find((entry) => entry.method !== "anonymous");
  if (!signIn) return false;
  const ageMs = nowMs - signIn.timestamp * 1000;
  return ageMs <= maxAgeMs && ageMs >= -CLOCK_SKEW_MS;
}
