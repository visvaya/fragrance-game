import createBundleAnalyzer from "@next/bundle-analyzer";
import { withSentryConfig } from "@sentry/nextjs/config";
import createNextIntlPlugin from "next-intl/plugin";

import type { NextConfig } from "next";

import { SECURITY_HEADERS } from "./lib/security-headers";

const assetsHost = process.env.NEXT_PUBLIC_ASSETS_HOST?.trim();
if (!assetsHost && process.env.SKIP_ENV_VALIDATION !== "1") {
  throw new Error(
    "NEXT_PUBLIC_ASSETS_HOST is required: set it to the public image host (no scheme).",
  );
}

const withNextIntl = createNextIntlPlugin({
  experimental: {
    // Messages are compiled at build time, so the ICU parser stays out of the browser bundle.
    messages: {
      format: "json",
      locales: "infer",
      path: "./messages",
      precompile: true,
    },
  },
});
const withBundleAnalyzer = createBundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

const nextConfig: NextConfig = {
  reactCompiler: true,
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "date-fns",
      "@radix-ui/react-icons",
      "@radix-ui/react-alert-dialog",
      "@radix-ui/react-avatar",
      "@radix-ui/react-dialog",
      "@radix-ui/react-label",
      "@radix-ui/react-scroll-area",
      "@radix-ui/react-separator",
      "@radix-ui/react-slot",
      "@radix-ui/react-tooltip",
    ],
    turbopackFileSystemCacheForDev: true,
    // Production builds do not reuse Turbopack's file cache.
    turbopackFileSystemCacheForBuild: false,
  },
  serverExternalPackages: [
    "@opentelemetry/instrumentation",
    "@opentelemetry/semantic-conventions",
    "@apm-js-collab/code-transformer",
  ],
  images: {
    formats: ["image/avif", "image/webp"],
    qualities: [75, 90],
    remotePatterns: [
      ...(assetsHost
        ? [
            {
              protocol: "https" as const,
              hostname: assetsHost,
              port: "",
              pathname: "/a/**",
            },
          ]
        : []),
    ],
  },
  poweredByHeader: false,
  agentRules: false,
  // proxy.ts skips static files (robots.txt, sitemap.xml, build assets), so they get the same
  // headers here; the proxy still sets them, with the per-request CSP, on everything it handles.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: Object.entries(SECURITY_HEADERS).map(([key, value]) => ({
          key,
          value,
        })),
      },
    ];
  },
  async rewrites() {
    const posthogHost =
      process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://eu.i.posthog.com";
    const supabaseUrl =
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      "https://pub-2c37ff9f03ea40878492e7f72ef83fe3.supabase.co";

    return [
      {
        source: "/ph-proxy/static/:path*",
        destination: `${posthogHost.replace("eu.i", "eu-assets.i")}/static/:path*`,
      },
      {
        source: "/ph-proxy/:path*",
        destination: `${posthogHost}/:path*`,
      },
      {
        source: "/ph-proxy/decide",
        destination: `${posthogHost}/decide`,
      },
      // Supabase proxy for the browser client, which only calls the auth server.
      {
        source: "/api/db/auth/v1/:path*",
        destination: `${supabaseUrl}/auth/v1/:path*`,
      },
    ];
  },
};

const serverConfig = withSentryConfig(nextConfig, {
  // Build options: https://docs.sentry.io/platforms/javascript/guides/nextjs/configuration/build/
  // Source map upload needs both; without them (local builds) the build skips it.
  ...(process.env.SENTRY_ORG ? { org: process.env.SENTRY_ORG } : {}),
  ...(process.env.SENTRY_PROJECT
    ? { project: process.env.SENTRY_PROJECT }
    : {}),
  // Suppresses source map upload logs during build.
  silent: true,
  // Uploads a larger set of source maps for clearer stack traces (longer build).
  widenClientFileUpload: true,
  // Sends browser events through this app, so ad blockers and the Sentry domain filter do not
  // drop them. proxy.ts lets the route through without the API rate limit.
  tunnelRoute: "/api/monitoring",
  // Leaves out SDK parts the app does not use. Tracing stays: the server samples 10% of requests.
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
    excludeReplayIframe: true,
    excludeReplayShadowDom: true,
    excludeReplayWorker: true,
  },
  webpack: {
    // Creates Sentry cron monitors for the Vercel cron jobs (https://docs.sentry.io/product/crons/).
    automaticVercelMonitors: true,
  },
});

export default withNextIntl(withBundleAnalyzer(serverConfig));
