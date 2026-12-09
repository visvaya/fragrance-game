import * as Sentry from "@sentry/nextjs";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

import { RATE_LIMIT_MESSAGE_PREFIX } from "@/lib/rate-limit-error";
import { createMemoryLimiter, type MemoryRule } from "@/lib/memory-rate-limit";
import { deriveRateLimitKey, rateLimitKey } from "@/lib/rate-limit-key";

/** Longest wait for one Redis request. */
const REDIS_TIMEOUT_MS = 1000;

/**
 * Upstash Redis client backing every rate limiter below.
 *
 * `fromEnv()` reads UPSTASH_REDIS_REST_URL/TOKEN straight from process.env. That is
 * intentional: both are declared in the server schema of lib/env.ts, so a missing or
 * malformed value already fails at startup with a Zod error naming the variable.
 * Reading them through `env` here instead would trip the t3-env client guard in any
 * jsdom test that transitively imports this module.
 *
 * Without the limits a Redis that does not answer would hold a move for seconds (the client's
 * own retries alone take over four) or forever.
 */
export const redis = Redis.fromEnv({
  retry: { retries: 1 },
  signal: () => AbortSignal.timeout(REDIS_TIMEOUT_MS),
});

/** Shortest server secret that lib/env.ts accepts. */
const MIN_SECRET_LENGTH = 32;

/**
 * Key of the Redis counters, derived from a server secret that lib/env.ts already requires
 * (read from process.env for the reason given at `redis`). Redis never holds a raw IP address or
 * player id, so a leaked Redis token does not expose them. Without the secret it throws, and
 * the caller treats that as a Redis outage: reported, limits counted in memory, no weak keys.
 */
const counterKey = (): Buffer => {
  // eslint-disable-next-line no-restricted-properties -- lib/env.ts validates it; `env` would throw in jsdom tests (see `redis`)
  const secret = process.env.GUEST_TICKET_SECRET ?? "";
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error("GUEST_TICKET_SECRET is missing or too short");
  }
  return deriveRateLimitKey(secret);
};

/**
 * What went wrong with Redis. The client's message also quotes the commands, so that part is cut
 * off.
 */
const describeRedisError = (error: unknown): string =>
  error instanceof Error
    ? `${error.name}: ${error.message.replace(/, command was:.*/s, "")}`
    : "unknown error";

/** Whether the current outage of the rate limiter has been reported. */
let isOutageReported = false;

/**
 * Asks the limiter about one request. A Redis that is down, over its quota or too slow must not
 * stop the game, so it answers null and the caller decides (moves pass, other limits are
 * counted in memory); the outage is reported once per server instance, until Redis answers again.
 * @param limiter - Limiter to ask.
 * @param key - Whose requests to count: a user id or an IP address.
 */
export async function limitUnlessDown(
  limiter: Ratelimit,
  key: string,
): Promise<Awaited<ReturnType<Ratelimit["limit"]>> | null> {
  try {
    const result = await limiter.limit(rateLimitKey(counterKey(), key));
    // A key blocked earlier is refused from memory, without asking Redis.
    if (result.reason !== "cacheBlock") {
      // eslint-disable-next-line fp/no-mutation -- module-level flag, so that an outage is reported once
      isOutageReported = false;
    }
    return result;
  } catch (error) {
    if (!isOutageReported) {
      // eslint-disable-next-line fp/no-mutation -- module-level flag, so that an outage is reported once
      isOutageReported = true;
      const reason = describeRedisError(error);
      console.error(
        "Rate limiter unavailable, limits counted in memory:",
        reason,
      );
      Sentry.captureException(new Error("Rate limiter unavailable"), {
        extra: { reason },
      });
    }
    return null;
  }
}

const MINUTE_MS = 60_000;

/**
 * Upstash limiter of one rule: a sliding window of the same length.
 * @param prefix - Redis key prefix of the limiter.
 * @param rule - Requests per window.
 */
export const slidingLimiter = (prefix: string, rule: MemoryRule): Ratelimit =>
  new Ratelimit({
    limiter: Ratelimit.slidingWindow(rule.requests, `${rule.windowMs} ms`),
    prefix,
    redis,
  });

/**
 * One action's limit per user id or IP address: its Upstash limiter and the rule it counts.
 * @param action - Name of the action, part of the Redis key prefix.
 * @param requests - Requests allowed per window.
 * @param windowMs - Window length.
 */
const limitOf = (action: string, requests: number, windowMs: number) => {
  const rule = { requests, windowMs };
  return { limiter: slidingLimiter(`ratelimit:${action}`, rule), rule };
};

/**
 * Rate limits per action; exported only for tests.
 * @internal
 */
export const limits = {
  // once per typed query of a signed-in player
  autocomplete: limitOf("autocomplete", 60, MINUTE_MS),
  // unauthenticated searches on cache miss, stricter to deter scraping
  autocomplete_anon: limitOf("autocomplete_anon", 20, MINUTE_MS),
  // rare and irreversible; a few retries after a failed re-auth
  deleteAccount: limitOf("deleteAccount", 3, 10 * MINUTE_MS),
  // game loading and refreshing
  getDailyChallenge: limitOf("getDailyChallenge", 30, MINUTE_MS),
  // per IP, for callers without any session (direct action calls); an anonymous player is a
  // Supabase user and goes through the per-user getDailyChallenge limit
  getDailyChallenge_anon: limitOf("getDailyChallenge_anon", 60, MINUTE_MS),
  // once per page load of an account with a guest hint
  getPendingGuestMerge: limitOf("getPendingGuestMerge", 60, MINUTE_MS),
  // once per SSR page view of a signed-in player
  getPlayerDailySession: limitOf("getPlayerDailySession", 30, MINUTE_MS),
  // once per opening of the sessions dialog
  getSessions: limitOf("getSessions", 30, MINUTE_MS),
  // own budget, so merge attempts cannot block declining
  guestDecline: limitOf("guestDecline", 10, 10 * MINUTE_MS),
  // rare operation, prevents account-takeover loops
  guestMerge: limitOf("guestMerge", 3, 10 * MINUTE_MS),
  // per IP; sign-up and password reset submit one check each
  passwordCheck: limitOf("passwordCheck", 10, MINUTE_MS),
  // rare destructive operation
  revokeAllSessions: limitOf("revokeAllSessions", 3, 10 * MINUTE_MS),
  revokeSession: limitOf("revokeSession", 10, MINUTE_MS),
  // same limit as submitGuess
  skipAttempt: limitOf("skipAttempt", 10, MINUTE_MS),
  // prevents session spam
  startGame: limitOf("startGame", 5, MINUTE_MS),
  // anti-brute-force for guesses
  submitGuess: limitOf("submitGuess", 10, MINUTE_MS),
};

type LimitedAction = keyof typeof limits;

/**
 * Moves pass while Redis is down: the game session already bounds them (one session per
 * challenge, six attempts), so a count per server instance adds no protection.
 */
const MOVES: ReadonlySet<LimitedAction> = new Set<LimitedAction>([
  "skipAttempt",
  "startGame",
  "submitGuess",
]);

/** The limits counted in this instance's memory while Redis does not answer. */
const allowedWhileDown = createMemoryLimiter(() => Date.now());

/**
 * Checks the rate limit for a specific action and user.
 * Throws an error if the limit is exceeded. While Redis is down the limits other than moves
 * are counted in memory and moves pass.
 * @param action - Action whose limit applies.
 * @param userId - User id or IP address to count the request against.
 */
export async function checkRateLimit(
  action: LimitedAction,
  userId: string,
): Promise<void> {
  const { limiter, rule } = limits[action];
  const result = await limitUnlessDown(limiter, userId);
  const isAllowed =
    result === null
      ? MOVES.has(action) || allowedWhileDown(action, userId, rule)
      : result.success;

  if (!isAllowed) {
    throw new Error(
      `${RATE_LIMIT_MESSAGE_PREFIX} for ${action}. Please try again later.`,
    );
  }
}
