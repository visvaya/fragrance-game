import "server-only";

import { cookies, headers } from "next/headers";

import { createServerClient } from "@supabase/ssr";

import { SUPABASE_REQUEST_TIMEOUT_MS } from "@/lib/constants";
import { env } from "@/lib/env";

import { fetchWithTimeout } from "./fetch-with-timeout";

import type { Database } from "@/types/supabase";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Server-side requests to Supabase fail after the limit instead of hanging. */
const timedFetch = fetchWithTimeout(
  SUPABASE_REQUEST_TIMEOUT_MS,
  // eslint-disable-next-line no-restricted-globals -- the fetch supabase-js uses by default, given back to it with a time limit
  fetch,
);

/**
 * Supabase client of the request's user for Server Components, Route Handlers and Server Actions,
 * through \`@supabase/ssr\` with the Next.js cookie store.
 *
 * In Server Components the cookies are read-only, so a refreshed session cannot be stored there.
 * @returns Supabase client bound to the request's cookies
 * @throws {Error} when the environment variables are missing
 * @example
 * ```tsx
 * // W Server Component
 * import { createClient } from '@/lib/supabase/server'
 *
 * export default async function Page() {
 *   const supabase = await createClient()
 *   const { data } = await supabase.from('perfumes').select()
 *   // ...
 * }
 * ```
 */
export async function createClient(): Promise<SupabaseClient<Database>> {
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  const cookieStore = await cookies();
  const headersList = await headers();
  const userAgent = headersList.get("user-agent") || undefined;

  return createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, options, value } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // setAll fails in a Server Component, whose cookies are read-only.
          // Supabase SSR warns when the session needed a refresh.
        }
      },
    },
    global: {
      fetch: timedFetch,
      headers: {
        "user-agent": userAgent ?? "",
      },
    },
  });
}

/**
 * Supabase client with the service role key, which bypasses RLS.
 *
 * Server only (Server Actions, Route Handlers): never pass it or its key to the browser.
 * @returns Supabase client with administrative rights
 * @throws {Error} when SUPABASE_SERVICE_ROLE_KEY is missing
 */
export function createAdminClient(): SupabaseClient<Database> {
  return createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.SUPABASE_SERVICE_ROLE_KEY,
    {
      cookies: {
        getAll: () => [],
        setAll: () => {
          // Admin client doesn't need to persist cookies
        },
      },
      global: { fetch: timedFetch },
    },
  );
}
