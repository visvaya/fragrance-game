import { unstable_cache } from "next/cache";

import * as Sentry from "@sentry/nextjs";

/** Thrown inside the cached loader so the data cache stores nothing for a null result. */
class NothingToCacheError extends Error {}

/**
 * `unstable_cache` for a loader that returns null when it has nothing to show, which includes a
 * failed database read. Only found values are cached: a null result or a thrown error is not
 * stored, so a short outage does not leave the cached null in place until the entry expires.
 * Errors are logged, reported and returned as null, like a missing value.
 * @param load - Reads the value; null when there is none or the read failed.
 * @param keyParts - Cache key parts, as for `unstable_cache`.
 * @param options - Revalidation, as for `unstable_cache`.
 * @param options.revalidate - Seconds a found value stays cached.
 * @param options.tags - Tags that `revalidateTag` clears the entry with.
 * @returns The loader with found values cached.
 */
export function cacheFound<Arguments extends unknown[], Value>(
  load: (...arguments_: Arguments) => Promise<Value | null>,
  keyParts: string[],
  options: { revalidate: number; tags: string[] },
): (...arguments_: Arguments) => Promise<Value | null> {
  const cached = unstable_cache(
    async (...arguments_: Arguments): Promise<Value> => {
      const value = await load(...arguments_);
      if (value === null) throw new NothingToCacheError();
      return value;
    },
    keyParts,
    options,
  );
  return async (...arguments_) => {
    try {
      return await cached(...arguments_);
    } catch (error) {
      if (!(error instanceof NothingToCacheError)) {
        console.error("[cacheFound] Loading failed:", keyParts, error);
        Sentry.captureException(error);
      }
      return null;
    }
  };
}
