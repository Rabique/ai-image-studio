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

export type AdminUser = {
  id: string;
  email: string | null;
  full_name: string | null;
  role: "admin" | "user" | null;
  created_at: string;
};

export type AdminSubscription = {
  user_id: string;
  product_key: string;
  status: string;
  current_period_end: string;
};

export type AdminPayment = {
  polar_environment: string;
  polar_order_id: string;
  user_id: string | null;
  product_name: string | null;
  status: string;
  paid: boolean;
  currency: string;
  total_amount: number;
  refunded_amount: number;
  provider_created_at: string;
};

export type AdminRefundRequest = {
  id: string;
  polar_environment: string;
  polar_order_id: string;
  user_id: string | null;
  reason: string;
  requested_amount: number | null;
  status: string;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
  resolved_by: string | null;
  resolved_at: string | null;
};

export type AdminPolarRefund = {
  polar_environment: string;
  polar_refund_id: string;
  polar_order_id: string;
  refund_request_id: string | null;
  status: string;
  currency: string;
  amount: number;
  provider_created_at: string;
};

type PlanCreditSetting = {
  product_key: string;
  effective_at: string;
  credits: number;
  changed_by: string | null;
};

export type PlanPriceOperation = {
  id: string;
  environment: string;
  product_key: string;
  requested_price: number;
  original_price_id: string;
  initiated_by: string | null;
  started_at: string;
  completed_at: string | null;
  outcome: "confirmed" | "reviewed" | null;
};

type BillingDatabase = {
  public: {
    Tables: {
      users: { Row: AdminUser; Insert: never; Update: never; Relationships: [] };
      user_subscriptions: { Row: AdminSubscription; Insert: never; Update: never; Relationships: [] };
      payment_history: { Row: AdminPayment; Insert: never; Update: never; Relationships: [] };
      refund_requests: {
        Row: AdminRefundRequest;
        Insert: never;
        Update: Pick<AdminRefundRequest, "status" | "resolution_note" | "resolved_by" | "resolved_at" | "updated_at">;
        Relationships: [];
      };
      polar_refunds: { Row: AdminPolarRefund; Insert: never; Update: never; Relationships: [] };
      plan_credit_settings: {
        Row: PlanCreditSetting;
        Insert: Pick<PlanCreditSetting, "product_key" | "credits" | "changed_by">;
        Update: never;
        Relationships: [];
      };
      plan_price_operations: {
        Row: PlanPriceOperation;
        Insert: Pick<PlanPriceOperation, "environment" | "product_key" | "requested_price" | "original_price_id" | "initiated_by">;
        Update: Pick<PlanPriceOperation, "completed_at" | "outcome">;
        Relationships: [];
      };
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
      sync_polar_billing_snapshot: {
        Args: {
          p_environment: "sandbox" | "production";
          p_kind: "order" | "refund";
          p_data: SupabaseJson;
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
