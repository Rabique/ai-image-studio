import { createClient } from "@supabase/supabase-js";

export type SupabaseJson = string | number | boolean | null | SupabaseJson[] | { [key: string]: SupabaseJson | undefined };

type BillingSummary = {
  balance: number;
  high_remaining: number;
  plan: string | null;
  subscription_status: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  pending_plan: string | null;
};

type ReservationResult =
  | { status: "reserved"; id: string; credits: number; high_remaining: number }
  | { status: "insufficient_credits"; balance: number; required: number }
  | { status: "high_limit"; high_remaining: 0 }
  | { status: "invalid_quality" | "unauthenticated" };

type CurrentSubscription = {
  polar_subscription_id: string;
  product_key: string;
  pending_product_key: string | null;
  status: string;
  current_period_end: string;
  cancel_at_period_end: boolean;
} | null;

type GeneratedImageInput = {
  id: string;
  user_id: string;
  storage_path: string;
  prompt: string;
  mode: string;
  aspect_ratio: string;
  storage_provider: string;
  provider_output_url: string;
  prediction_id: string;
  resolution: string;
  quality: string;
  content_type: string;
  size_bytes: number;
};

type BillingDatabase = {
  public: {
    Tables: {
      generated_images: {
        Row: { id: string; user_id: string; storage_path: string; storage_provider: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      reserve_generation_credits: {
        Args: { p_user_id: string; p_quality: string };
        Returns: ReservationResult;
      };
      release_generation_credit_reservation: {
        Args: { p_reservation_id: string };
        Returns: boolean;
      };
      record_generated_image_with_credits: {
        Args: { p_reservation_id: string; p_image: GeneratedImageInput };
        Returns: boolean;
      };
      get_billing_summary: {
        Args: { p_user_id: string };
        Returns: BillingSummary;
      };
      get_current_subscription_for_user: {
        Args: { p_user_id: string };
        Returns: CurrentSubscription;
      };
      billing_subscription_ordering_ready: {
        Args: Record<string, never>;
        Returns: boolean;
      };
      get_polar_subscription_sync_target: {
        Args: { p_user_id: string };
        Returns: { id: string; revision: string } | null;
      };
      reconcile_polar_subscription: {
        Args: {
          p_user_id: string;
          p_revision: string;
          p_subscription: SupabaseJson;
          p_product_key: string;
          p_pending_product_key: string | null;
        };
        Returns: string;
      };
      process_polar_webhook: {
        Args: {
          p_webhook_id: string;
          p_event_type: string;
          p_event_data: SupabaseJson;
          p_product_key: string | null;
          p_pending_product_key: string | null;
        };
        Returns: string;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

let adminClient: ReturnType<typeof createClient<BillingDatabase>> | undefined;

export function getSupabaseAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SB_SECRET_KEY;
  if (!url || !secretKey) {
    throw new Error("Supabase URL and server-only SUPABASE_SERVICE_ROLE_KEY or SB_SECRET_KEY must be configured.");
  }

  adminClient ??= createClient<BillingDatabase>(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  return adminClient;
}
