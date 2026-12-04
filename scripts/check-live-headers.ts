// Checks the deployed site: the game page and /robots.txt serve every header of lib/security-headers.ts with its
// value and a nonce-based Content-Security-Policy, and /api/healthcheck answers ok with a version.
// Run by the site monitor workflow (.github/workflows/site-monitor.yml) every six hours.
// Usage: node scripts/check-live-headers.ts <site-url>   (Node strips the types and runs it as an
// ES module, which allows the top-level await; tsx would compile it to CommonJS and reject it)
// Exit codes: 0 all served as expected, 1 a header or the healthcheck is wrong, 2 no answer.
import { z } from "zod";

import { SECURITY_HEADERS } from "../lib/security-headers.ts";
import { isMainModule } from "./is-main.ts";

const REQUEST_TIMEOUT_MS = 20_000;
const HEALTH = z.looseObject({ status: z.unknown(), version: z.unknown() });

/**
 * One problem per expected header that is missing or served with another value.
 * @param served - Headers of the response.
 * @param expected - Header name to exact value.
 */
export function headerProblems(
  served: Headers,
  expected: Readonly<Record<string, string>>,
): string[] {
  return Object.entries(expected).flatMap(([name, value]) => {
    const actual = served.get(name);
    return actual === value
      ? []
      : [`${name}: ${actual ?? "missing"}, expected ${value}`];
  });
}

/** Whether the sources hold a nonce with a value (base64 or base64url). */
const hasNonce = (sources: string[]): boolean =>
  sources.some((source) => /^'nonce-[\w+/-]+={0,2}'$/.test(source));

const inlineProblem = (name: string, sources: string[] | undefined): string[] =>
  sources?.includes("'unsafe-inline'")
    ? [`${name} allows 'unsafe-inline'`]
    : [];

/**
 * Problems of a Content-Security-Policy: scripts must need this response's nonce, inline scripts
 * stay blocked, and the page can be neither framed nor load plugins.
 * @param policy - The served header, or null when it is missing.
 */
export function cspProblems(policy: string | null): string[] {
  if (policy === null) return ["Content-Security-Policy: missing"];
  const directives = policy.split(";").map((part) => part.trim().split(/\s+/));
  const directive = (name: string) =>
    directives.find(([directiveName]) => directiveName === name)?.slice(1);
  const scripts = directive("script-src") ?? [];
  // script-src-elem (script elements) and script-src-attr (inline handlers) replace script-src
  // when present, so each one is held to the same rules.
  const elements = directive("script-src-elem");
  return [
    ...(hasNonce(scripts) ? [] : ["script-src has no nonce"]),
    ...inlineProblem("script-src", scripts),
    ...(elements === undefined || hasNonce(elements)
      ? []
      : ["script-src-elem has no nonce"]),
    ...inlineProblem("script-src-elem", elements),
    ...inlineProblem("script-src-attr", directive("script-src-attr")),
    ...(directive("frame-ancestors")?.join(" ") === "'none'"
      ? []
      : ["frame-ancestors is not 'none'"]),
    ...(directive("object-src")?.join(" ") === "'none'"
      ? []
      : ["object-src is not 'none'"]),
  ];
}

/**
 * Problems of the healthcheck answer.
 * @param status - HTTP status.
 * @param body - The JSON body parsed with HEALTH, or null when it is not such an object.
 */
export function healthProblems(
  status: number,
  body: z.infer<typeof HEALTH> | null,
): string[] {
  const fields = body ?? { status: undefined, version: undefined };
  return [
    ...(status === 200 ? [] : [`healthcheck: HTTP ${status}`]),
    ...(fields.status === "ok"
      ? []
      : [
          `healthcheck: status ${JSON.stringify(fields.status)}, expected "ok"`,
        ]),
    ...(typeof fields.version === "string" &&
    /^\d+\.\d+\.\d+$/.test(fields.version)
      ? []
      : ["healthcheck: no version"]),
  ];
}

async function main(siteUrl: string | undefined): Promise<number> {
  if (!siteUrl) {
    console.error("usage: check-live-headers.ts <site-url>");
    return 2;
  }
  const init = {
    headers: { "Cache-Control": "no-cache" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  };
  try {
    const page = await fetch(new URL("/en", siteUrl), init);
    // A static file comes from next.config.ts headers, not from the proxy.
    const robots = await fetch(new URL("/robots.txt", siteUrl), init);
    const health = await fetch(new URL("/api/healthcheck", siteUrl), init);
    const body = HEALTH.safeParse(await health.json().catch(() => null));
    const problems = [
      ...(page.ok ? [] : [`/en: HTTP ${page.status}`]),
      ...headerProblems(page.headers, SECURITY_HEADERS),
      ...headerProblems(robots.headers, SECURITY_HEADERS).map(
        (problem) => `/robots.txt ${problem}`,
      ),
      ...cspProblems(page.headers.get("Content-Security-Policy")),
      ...healthProblems(health.status, body.success ? body.data : null),
    ];
    if (problems.length > 0)
      console.error(`${siteUrl}:\n${problems.join("\n")}`);
    return problems.length > 0 ? 1 : 0;
  } catch (error) {
    console.error(
      `${siteUrl}: no answer (${error instanceof Error ? error.message : String(error)})`,
    );
    return 2;
  }
}

if (isMainModule(import.meta.url, process.argv[1]))
  process.exitCode = await main(process.argv[2]);
