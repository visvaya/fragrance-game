import { redirect } from "next/navigation";

import { getTranslations } from "next-intl/server";

import { revokeSession } from "@/app/actions/auth-actions";
import { SessionCard } from "@/components/auth/session-card";
import { MAX_LISTED_SESSIONS } from "@/lib/constants";
import { getRequestUser } from "@/lib/supabase/request-user";
import { createAdminClient } from "@/lib/supabase/server";

/** Displays all active sessions for the authenticated user with option to revoke each. */
export default async function SessionsPage() {
  const { user } = await getRequestUser();
  const t = await getTranslations("Sessions");

  if (!user) {
    redirect("/auth/login");
  }

  // The server client bypasses RLS: the user_id filter keeps the list to the caller's sessions.
  const { data: sessions } = await createAdminClient()
    .from("user_sessions")
    .select(
      "id, user_id, device_info, ip_address, last_active_at, created_at, revoked_at",
    )
    .eq("user_id", user.id)
    .is("revoked_at", null)
    .order("last_active_at", { ascending: false })
    .limit(MAX_LISTED_SESSIONS);

  return (
    <div className="container mx-auto max-w-2xl py-8">
      <h1 className="mb-6 text-2xl font-bold">{t("title")}</h1>
      <p className="mb-6 text-muted-foreground">{t("description")}</p>

      <div className="space-y-4">
        {sessions?.map((session) => (
          <SessionCard
            isCurrent={false} // Will be updated by client hook if we wrap it or handle in Card
            key={session.id}
            onRevoke={revokeSession}
            session={session}
          />
        ))}

        {(!sessions || sessions.length === 0) && (
          <p className="text-muted-foreground">{t("noSessions")}</p>
        )}
      </div>
    </div>
  );
}
