import { isAuthSessionMissingError, type AuthError } from "@supabase/supabase-js";

export function isUnauthenticated(error: AuthError) {
  return isAuthSessionMissingError(error) || [400, 401, 403].includes(error.status ?? 0);
}
