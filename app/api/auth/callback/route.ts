import { NextResponse } from "next/server";

import { authErrorKey } from "@/lib/auth/auth-error-key";
import { redirectPathFrom } from "@/lib/auth/redirect-path";
import { clientIpFromHeaders } from "@/lib/client-ip";
import { createAdminClient, createClient } from "@/lib/supabase/server";

/** Handles every Supabase auth redirect (OAuth, sign-up and reset links): exchanges the code for a session and patches session metadata. */
export async function GET(request: Request): Promise<Response> {
  const { origin, searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const next = redirectPathFrom(searchParams);

  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      // Update session metadata with real browser info (replacing "node")
      const userAgent = request.headers.get("user-agent") || "unknown";
      const ip = clientIpFromHeaders(request.headers);

      // We use Admin Client because standard client might not have permissions to update user_sessions
      // or the RLS might be strict. It's safer to do this system-level fix here.
      const adminSupabase = createAdminClient();

      // We target the MOST RECENT session for this user that looks like it was created by the server just now
      const recentThreshold = new Date(Date.now() - 30_000).toISOString(); // 30 seconds ago

      // Attempt to update the session to reflect the real device
      await adminSupabase
        .from("user_sessions")
        .update({
          device_info: { user_agent: userAgent },
          ip_address: ip,
        })
        .eq("user_id", data.session.user.id)
        .gte("created_at", recentThreshold)
        // Only replace if it's currently marked as node/server (which it should be from the trigger)
        // This is a safety check to avoid overwriting if for some reason it's already correct.
        .ilike("device_info->>user_agent", "%node%");
      // We can't use order/limit in update easily without a subquery,
      // but given the timestamp constraint and user_id, it should be the right one.

      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  // The login page shows the error as a message: the provider's own reason (an expired or used
  // link) when it has a message of its own, otherwise a code that could not be exchanged.
  const providerCode = authErrorKey(searchParams.get("error_code"));
  const failure = new URLSearchParams(
    !code && providerCode !== "unknown"
      ? {
          error: searchParams.get("error") ?? "auth_error",
          error_code: providerCode,
        }
      : { error: "AuthCodeError" },
  );
  return NextResponse.redirect(`${origin}/auth/login?${failure.toString()}`);
}
