import { describe, expect, it } from "vitest";

import { SECURITY_HEADERS } from "../lib/security-headers";
import {
  cspProblems,
  headerProblems,
  healthProblems,
} from "./check-live-headers";

const POLICY =
  "default-src 'self'; script-src 'self' 'nonce-abc123' 'strict-dynamic' https://challenges.cloudflare.com; frame-ancestors 'none'; object-src 'none'";

describe("headerProblems", () => {
  it("accepts every expected header with its value, in any name case", () => {
    const served = new Headers(
      Object.entries(SECURITY_HEADERS).map(([name, value]) => [
        name.toLowerCase(),
        value,
      ]),
    );

    expect(headerProblems(served, SECURITY_HEADERS)).toEqual([]);
  });

  it("names a missing header and one with another value", () => {
    const served = new Headers(Object.entries(SECURITY_HEADERS));
    served.delete("X-Frame-Options");
    served.set("Referrer-Policy", "unsafe-url");

    expect(headerProblems(served, SECURITY_HEADERS)).toEqual([
      "Referrer-Policy: unsafe-url, expected strict-origin-when-cross-origin",
      "X-Frame-Options: missing, expected DENY",
    ]);
  });
});

describe("cspProblems", () => {
  it("accepts a nonce policy that blocks framing and plugins", () => {
    expect(cspProblems(POLICY)).toEqual([]);
  });

  it("rejects a missing policy", () => {
    expect(cspProblems(null)).toEqual(["Content-Security-Policy: missing"]);
  });

  it("rejects inline scripts and a policy without a nonce or its framing rules", () => {
    expect(
      cspProblems("default-src 'self'; script-src 'self' 'unsafe-inline'"),
    ).toEqual([
      "script-src has no nonce",
      "script-src allows 'unsafe-inline'",
      "frame-ancestors is not 'none'",
      "object-src is not 'none'",
    ]);
  });

  it("rejects a nonce source without a value", () => {
    expect(cspProblems(POLICY.replace("'nonce-abc123'", "'nonce-'"))).toEqual([
      "script-src has no nonce",
    ]);
  });

  it("checks script-src-elem and script-src-attr, which override script-src when present", () => {
    expect(
      cspProblems(
        `${POLICY}; script-src-elem 'self' 'unsafe-inline'; script-src-attr 'unsafe-inline'`,
      ),
    ).toEqual([
      "script-src-elem has no nonce",
      "script-src-elem allows 'unsafe-inline'",
      "script-src-attr allows 'unsafe-inline'",
    ]);
  });
});

describe("healthProblems", () => {
  it("accepts an ok answer with a version", () => {
    expect(healthProblems(200, { status: "ok", version: "0.12.3" })).toEqual(
      [],
    );
  });

  it("names a failing status, a wrong body and a missing version", () => {
    expect(healthProblems(503, { status: "down", version: undefined })).toEqual(
      [
        "healthcheck: HTTP 503",
        'healthcheck: status "down", expected "ok"',
        "healthcheck: no version",
      ],
    );
  });
});
