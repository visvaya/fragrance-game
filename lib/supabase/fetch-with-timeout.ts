/** The `fetch` signature the Supabase clients accept as `global.fetch`. */
type Fetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

/**
 * Wraps `fetch` so a request that gets no answer within `timeoutMs` fails with a TimeoutError
 * instead of waiting for the network or a gateway to give up, which can take a minute. An abort
 * signal passed by the caller still works.
 * @param timeoutMs - Longest wait for the response, in milliseconds.
 * @param fetchImpl - The fetch to wrap.
 * @returns A fetch with the time limit.
 */
export function fetchWithTimeout(timeoutMs: number, fetchImpl: Fetch): Fetch {
  return async (input, init) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal
      ? AbortSignal.any([init.signal, timeout])
      : timeout;
    return fetchImpl(input, { ...init, signal });
  };
}
