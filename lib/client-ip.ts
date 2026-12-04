import { headers } from "next/headers";

/**
 * Client IP for per-IP rate limits: the first `x-forwarded-for` entry, then `x-real-ip`,
 * else "unknown" (all such requests then share one budget). Trusts the hosting proxy to set
 * the headers, which holds on Vercel.
 * @param requestHeaders - Headers of the incoming request.
 */
export function clientIpFromHeaders(
  requestHeaders: Pick<Headers, "get">,
): string {
  return (
    requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    requestHeaders.get("x-real-ip") ??
    "unknown"
  );
}

/** Client IP of the current server action request (see `clientIpFromHeaders`). */
export async function getClientIp(): Promise<string> {
  return clientIpFromHeaders(await headers());
}
