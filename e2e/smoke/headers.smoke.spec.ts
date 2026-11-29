import { test, expect } from "@playwright/test";

import { SECURITY_HEADERS } from "../../lib/security-headers";

// The game page gets its headers from proxy.ts; files the proxy skips (robots.txt, sitemap.xml,
// build assets) get them from next.config.ts, so each kind of response is checked here.
const PATHS = ["/en", "/robots.txt", "/sitemap.xml"] as const;

test.describe("Security headers @smoke", () => {
  for (const path of PATHS) {
    test(`${path} serves every security header once`, async ({ request }) => {
      const response = await request.get(path);
      expect(response.ok()).toBe(true);
      const headers = response.headers();
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
        expect(headers[name.toLowerCase()], name).toBe(value);
      }
    });
  }
});
