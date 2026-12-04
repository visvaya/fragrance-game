import { cache } from "react";

import type { AuthError, User } from "@supabase/supabase-js";

import { createClient } from "./server";

/** What {@link getRequestUser} returns. */
type RequestUser = {
  error: AuthError | null;
  supabase: Awaited<ReturnType<typeof createClient>>;
  user: User | null;
};

/**
 * The user of this request, checked with the auth server, with the client that read it.
 * `user` is null when the visitor is signed out or the check failed; `error` says which.
 * Within one server render the check runs once, however many components call this; a server
 * action is not part of a render, so each of its calls reads the user afresh.
 * @returns The request's Supabase client, its user and the auth error, if any.
 */
export const getRequestUser = cache(async (): Promise<RequestUser> => {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  return { error, supabase, user };
});
