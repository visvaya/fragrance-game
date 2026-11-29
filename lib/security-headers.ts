/**
 * Security headers the proxy sets on every response next to the per-request Content-Security-Policy.
 * The site monitor (scripts/check-live-headers.ts) checks the served headers against this list.
 */
export const SECURITY_HEADERS = {
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-XSS-Protection": "1; mode=block",
} as const satisfies Record<string, string>;
