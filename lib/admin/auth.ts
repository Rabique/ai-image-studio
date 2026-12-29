import "server-only";
import { isUnauthenticated } from "../supabase/auth-errors";
import { getSupabaseServerClient } from "../supabase/server";

export async function getAdminAccess() {
  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error && !isUnauthenticated(error)) {
    console.error("Admin session verification failed:", error.name);
    return { status: 503 } as const;
  }
  const userId = data?.claims?.sub;
  if (!userId) return { status: 401 } as const;

  const result = await supabase.from("users").select("role").eq("id", userId).maybeSingle();
  if (result.error) {
    console.error("Admin role verification failed:", result.error.message);
    return { status: 503 } as const;
  }
  if (result.data?.role !== "admin") return { status: 403 } as const;
  return { status: 200, userId } as const;
}

export function adminError(status: 401 | 403 | 503) {
  const message = status === 401 ? "로그인이 필요합니다."
    : status === 403 ? "관리자 권한이 없습니다."
      : "관리자 권한을 확인하지 못했습니다.";
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}
