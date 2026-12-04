import type { RateLimited } from "@/lib/rate-limit-error";

/** The value of an action that was not rate limited; a refusal fails the test. */
export const played = async <T>(
  response: Promise<RateLimited<T>>,
): Promise<T> => {
  const result = await response;
  if (!result.ok) throw new Error(`Action refused: ${result.error}`);
  return result.value;
};

/** An action result that was not rate limited. */
export const allowed = <T>(value: T): RateLimited<T> & { ok: true } => ({
  ok: true,
  value,
});
