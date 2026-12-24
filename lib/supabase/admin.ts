import { createClient } from "@supabase/supabase-js";

type QuotaDatabase = {
  public: {
    Tables: Record<string, never>;
    Views: Record<string, never>;
    Functions: {
      reserve_image_generation: {
        Args: { p_user_id: string };
        Returns:
          | { status: "reserved"; id: string }
          | { status: "user_limit" | "global_limit" | "unauthenticated" };
      };
      finish_image_generation: {
        Args: { p_attempt_id: string; p_succeeded: boolean };
        Returns: boolean;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

let adminClient: ReturnType<typeof createClient<QuotaDatabase>> | undefined;

export function getSupabaseAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !secretKey) {
    throw new Error("Supabase URL and server-only service role key must be configured.");
  }

  adminClient ??= createClient<QuotaDatabase>(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  return adminClient;
}
