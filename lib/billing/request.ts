import { isUnauthenticated } from "../supabase/auth-errors";
import { getSupabaseServerClient } from "../supabase/server";

export function sameOriginRequest(request: Request) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

export async function getBillingUser() {
  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error && !isUnauthenticated(error)) {
    console.error("Billing session verification failed:", error.name);
    return { response: Response.json({ error: "로그인 상태를 확인하지 못했습니다." }, { status: 503 }) } as const;
  }
  const userId = data?.claims?.sub;
  if (error || !userId) {
    return { response: Response.json({ error: "로그인이 필요합니다." }, { status: 401 }) } as const;
  }
  const email = typeof data.claims.email === "string" ? data.claims.email : null;
  return { userId, email } as const;
}

export function isBillingResponse(
  result: Awaited<ReturnType<typeof getBillingUser>>,
): result is { response: Response } {
  return "response" in result;
}
