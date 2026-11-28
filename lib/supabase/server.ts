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
 * Tworzy klienta Supabase do użycia w Server Components, Route Handlers i Server Actions.
 * Wykorzystuje \`@supabase/ssr\` z obsługą ciasteczek Next.js.
 *
 * UWAGA: Ten klient ma dostęp tylko do odczytu ciasteczek w Server Components.
 * Dla operacji wymagających zapisu ciasteczek (auth) użyj middleware.
 * @returns Promise z klientem Supabase skonfigurowanym dla serwera
 * @throws {Error} gdy brakuje zmiennych środowiskowych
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
          // Operacja setAll może zawieść w Server Component (read-only context).
          // Supabase SSR wyemituje ostrzeżenie, jeśli odświeżanie sesji jest wymagane.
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
 * Tworzy klienta administracyjnego Supabase z uprawnieniami SERVICE_ROLE.
 *
 * OSTRZEŻENIE: Używaj WYŁĄCZNIE w Server Actions/API Routes.
 * NIGDY nie eksponuj tego klienta na frontendzie!
 * @returns Klient Supabase z uprawnieniami administracyjnymi
 * @throws {Error} gdy brakuje SUPABASE_SERVICE_ROLE_KEY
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
