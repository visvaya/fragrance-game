import * as Sentry from "@sentry/nextjs";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

import { RATE_LIMIT_MESSAGE_PREFIX } from "@/lib/rate-limit-error";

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

/**
 * What went wrong with Redis. The client's message also quotes the commands, and their keys hold
 * player ids and IP addresses, so that part is cut off.
 */
const describeRedisError = (error: unknown): string =>
  error instanceof Error
    ? `${error.name}: ${error.message.replace(/, command was:.*/s, "")}`
    : "unknown error";

/** Whether the current outage of the rate limiter has been reported. */
let isOutageReported = false;

/**
 * Asks the limiter about one request. A Redis that is down, over its quota or too slow must not
 * stop the game, so it answers null and the caller lets the request through; the outage is
 * reported once per server instance, until Redis answers again.
 * @param limiter - Limiter to ask.
 * @param key - Whose requests to count: a user id or an IP address.
 */
export async function limitUnlessDown(
  limiter: Ratelimit,
  key: string,
): Promise<Awaited<ReturnType<Ratelimit["limit"]>> | null> {
  try {
    const result = await limiter.limit(key);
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
      console.error("Rate limiter unavailable, requests pass:", reason);
      Sentry.captureException(new Error("Rate limiter unavailable"), {
        extra: { reason },
      });
    }
    return null;
  }
}

export const limiters = {
  // 60 requests per minute per user
  autocomplete: new Ratelimit({
    limiter: Ratelimit.slidingWindow(60, "1 m"),
    prefix: "ratelimit:autocomplete",
    redis,
  }),
  // 20 requests per minute per IP (unauthenticated users on cache miss)
  autocomplete_anon: new Ratelimit({
    limiter: Ratelimit.slidingWindow(20, "1 m"),
    prefix: "ratelimit:autocomplete_anon",
    redis,
  }),
  // 30 requests per minute per user (game loading/refreshing)
  getDailyChallenge: new Ratelimit({
    limiter: Ratelimit.slidingWindow(30, "1 m"),
    prefix: "ratelimit:getDailyChallenge",
    redis,
  }),
  // 60 requests per minute per IP, for callers without any session (direct action calls); an
  // anonymous player is a Supabase user and goes through the per-user getDailyChallenge limit.
  getDailyChallenge_anon: new Ratelimit({
    limiter: Ratelimit.slidingWindow(60, "1 m"),
    prefix: "ratelimit:getDailyChallenge_anon",
    redis,
  }),
  // 60 requests per minute per user (once per page load of an account with a guest hint)
  getPendingGuestMerge: new Ratelimit({
    limiter: Ratelimit.slidingWindow(60, "1 m"),
    prefix: "ratelimit:getPendingGuestMerge",
    redis,
  }),
  // 30 requests per minute per user (once per SSR page view of a signed-in player)
  getPlayerDailySession: new Ratelimit({
    limiter: Ratelimit.slidingWindow(30, "1 m"),
    prefix: "ratelimit:getPlayerDailySession",
    redis,
  }),
  // 30 requests per minute per user (once per opening of the sessions dialog)
  getSessions: new Ratelimit({
    limiter: Ratelimit.slidingWindow(30, "1 m"),
    prefix: "ratelimit:getSessions",
    redis,
  }),
  // 10 requests per 10 minutes per user (own budget, so merge attempts cannot block declining)
  guestDecline: new Ratelimit({
    limiter: Ratelimit.slidingWindow(10, "10 m"),
    prefix: "ratelimit:guestDecline",
    redis,
  }),
  // 3 requests per 10 minutes per user (rare operation, prevent account-takeover loops)
  guestMerge: new Ratelimit({
    limiter: Ratelimit.slidingWindow(3, "10 m"),
    prefix: "ratelimit:guestMerge",
    redis,
  }),
  // 10 requests per minute per IP (sign-up and password reset submit one check each)
  passwordCheck: new Ratelimit({
    limiter: Ratelimit.slidingWindow(10, "1 m"),
    prefix: "ratelimit:passwordCheck",
    redis,
  }),
  // 3 requests per 10 minutes per user (rare destructive operation)
  revokeAllSessions: new Ratelimit({
    limiter: Ratelimit.slidingWindow(3, "10 m"),
    prefix: "ratelimit:revokeAllSessions",
    redis,
  }),
  // 10 requests per minute per user
  revokeSession: new Ratelimit({
    limiter: Ratelimit.slidingWindow(10, "1 m"),
    prefix: "ratelimit:revokeSession",
    redis,
  }),
  // 10 requests per minute per user (same limit as submitGuess)
  skipAttempt: new Ratelimit({
    limiter: Ratelimit.slidingWindow(10, "1 m"),
    prefix: "ratelimit:skipAttempt",
    redis,
  }),
  // 5 requests per minute per user (prevent session spam)
  startGame: new Ratelimit({
    limiter: Ratelimit.slidingWindow(5, "1 m"),
    prefix: "ratelimit:startGame",
    redis,
  }),
  // 10 requests per minute per user (anti-brute-force for guesses)
  submitGuess: new Ratelimit({
    limiter: Ratelimit.slidingWindow(10, "1 m"),
    prefix: "ratelimit:submitGuess",
    redis,
  }),
};

/**
 * Checks the rate limit for a specific action and user.
 * Throws an error if the limit is exceeded; passes while Redis is down.
 * @param action
 * @param userId
 */
export async function checkRateLimit(
  action: keyof typeof limiters,
  userId: string,
): Promise<void> {
  const result = await limitUnlessDown(limiters[action], userId);

  if (result?.success === false) {
    throw new Error(
      `${RATE_LIMIT_MESSAGE_PREFIX} for ${action}. Please try again later.`,
    );
  }
}
