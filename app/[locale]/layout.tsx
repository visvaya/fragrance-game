import type React from "react";

import { Geist, Geist_Mono, Playfair_Display, Caveat } from "next/font/google";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { SpeedInsights } from "@vercel/speed-insights/next";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getTranslations, getMessages } from "next-intl/server";

import { AuthErrorWatcher } from "@/components/auth/auth-error-watcher";
import { SignedOutNotice } from "@/components/auth/signed-out-notice";
import { UIPreferencesProvider } from "@/components/game/contexts/ui-preferences-context";
import { AnalyticsProviders } from "@/components/providers/analytics-providers";
import { LazyToaster } from "@/components/providers/lazy-toaster";
import { SmoothScrollProvider } from "@/components/providers/smooth-scroll-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { routing } from "@/i18n/routing";
import { env } from "@/lib/env";
import {
  alternateOpenGraphLocales,
  buildAlternates,
  localizedPath,
  openGraphLocale,
} from "@/lib/seo/alternates";
import { getSiteUrl } from "@/lib/seo/site-url";

import type { Metadata, Viewport } from "next";
import "@/app/globals.css";

const geistSans = Geist({
  display: "swap",
  preload: true,
  subsets: ["latin", "latin-ext"],
  variable: "--font-geist-sans",
});

const geistMono = Geist_Mono({
  display: "swap",
  preload: false, // mono font is not an LCP candidate – skip competing preload
  subsets: ["latin", "latin-ext"],
  variable: "--font-geist-mono",
});

const playfair = Playfair_Display({
  display: "swap",
  preload: true,
  subsets: ["latin", "latin-ext"],
  variable: "--font-playfair",
});

const caveat = Caveat({
  display: "swap",
  preload: true, // used in game-input + game-footer (above fold) – preload prevents CLS
  subsets: ["latin", "latin-ext"],
  variable: "--font-caveat",
  weight: ["400"],
});

/**
 * Page metadata for the locale: title, description, Open Graph and alternate languages.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Metadata" });

  return {
    alternates: buildAlternates(locale),
    description: t("description"),
    icons: {
      apple: "/apple-icon.png",
      icon: [
        {
          media: "(prefers-color-scheme: light)",
          url: "/icon-light-32x32.png",
        },
        {
          media: "(prefers-color-scheme: dark)",
          url: "/icon-dark-32x32.png",
        },
        {
          type: "image/svg+xml",
          url: "/icon.svg",
        },
      ],
    },
    keywords: ["perfume", "fragrance", "game", "wordle", "puzzle", "olfactory"], // Keywords often kept English or hybrid, but could be localized too
    metadataBase: getSiteUrl(),
    openGraph: {
      alternateLocale: [...alternateOpenGraphLocales(locale)],
      description: t("description"),
      locale: openGraphLocale(locale),
      siteName: "Eauxle",
      title: t("title"),
      type: "website",
      url: localizedPath(locale),
    },
    title: t("title"),
    twitter: {
      card: "summary",
      description: t("description"),
      title: t("title"),
    },
  };
}

/** Generates the viewport configuration. Required for Next.js 16 metadata API. */
export async function generateViewport({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Viewport> {
  await params; // Ensure it's awaited for Next.js 16 compliance
  return {
    initialScale: 1,
    interactiveWidget: "resizes-content",
    themeColor: [
      { color: "#FDFBF7", media: "(prefers-color-scheme: light)" },
      { color: "#1F1F22", media: "(prefers-color-scheme: dark)" },
    ],
    viewportFit: "cover",
    width: "device-width",
  };
}

/**
 * Root layout: fonts, theme bootstrap, connection hints and the providers of every page.
 */
export default async function RootLayout({
  children,
  params,
}: Readonly<{
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}>) {
  const { locale } = await params;

  // Ensure that the incoming `locale` is valid
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  // Providing all messages to the client
  // side is the easiest way to get started
  const messages = await getMessages();
  // Per-request CSP nonce from proxy.ts; reading it also keeps every page rendered per request.
  const requestHeaders = await headers();
  const nonce = requestHeaders.get("x-nonce") ?? undefined;

  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        {/* Blocking script: sets data-layout="wide" on <html> before first paint,
            eliminating the narrow→wide flash on desktop screens. Runs synchronously
            during <head> parsing, before the browser renders any body content.
            It also turns off scroll restoration: restoring the position on reload painted
            the top of the page first, then jumped down and animated the header away. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{history.scrollRestoration='manual'}catch(e){}try{var l=localStorage.getItem('fragrance-game-layout');if(l==='wide'||(!l&&window.innerWidth>=1024)){document.documentElement.setAttribute('data-layout','wide')}}catch(e){}`,
          }}
          nonce={nonce}
        />
        {/* Blocking script: applies dark class before first paint to prevent flash of light theme.
            Reads saved preference from localStorage; falls back to prefers-color-scheme. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('fragrance-game-theme');if(t==='dark'||(!t&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.classList.add('dark')}}catch(e){}`,
          }}
          nonce={nonce}
        />
        {/* Blocking script: applies large-text class before first paint to prevent font-size flash.
            Reads saved font preference from localStorage. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var f=localStorage.getItem('fragrance-game-font');if(f==='large'){document.documentElement.classList.add('large-text')}}catch(e){}`,
          }}
          nonce={nonce}
        />
        <link
          crossOrigin="anonymous"
          href={env.NEXT_PUBLIC_SUPABASE_URL}
          rel="preconnect"
        />
        {/* Sentry: dns-prefetch is enough, the SDK loads when the browser is idle */}
        <link href="https://browser.sentry-cdn.com" rel="dns-prefetch" />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${playfair.variable} ${caveat.variable} bg-background font-sans antialiased`}
        suppressHydrationWarning
      >
        <NextIntlClientProvider locale={locale} messages={messages}>
          <AnalyticsProviders>
            <UIPreferencesProvider>
              <SmoothScrollProvider>
                <TooltipProvider delayDuration={300}>
                  {children}
                </TooltipProvider>
                <AuthErrorWatcher />
                <SignedOutNotice />
                <LazyToaster />
              </SmoothScrollProvider>
            </UIPreferencesProvider>
          </AnalyticsProviders>
          <SpeedInsights />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
