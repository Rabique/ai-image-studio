import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isUnauthenticated } from "./lib/supabase/auth-errors";

export async function proxy(request: NextRequest) {
  const isDashboard = request.nextUrl.pathname === "/dashboard" || request.nextUrl.pathname.startsWith("/dashboard/");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    if (isDashboard) return new NextResponse("Supabase authentication is not configured.", { status: 503 });
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        response.headers.set("Cache-Control", "private, no-store");
      },
    },
  });

  const { data, error } = await supabase.auth.getClaims();
  const code = request.nextUrl.searchParams.get("code");
  const providerError = request.nextUrl.searchParams.has("error");

  function redirectTo(path: string) {
    const redirectResponse = NextResponse.redirect(new URL(path, request.url));
    response.cookies.getAll().forEach((cookie) => redirectResponse.cookies.set(cookie));
    redirectResponse.headers.set("Cache-Control", "private, no-store");
    return redirectResponse;
  }

  // The existing Supabase OAuth allowlist points to /dashboard.
  if (request.nextUrl.pathname === "/dashboard" && (code || providerError)) {
    const adminLogin = request.cookies.get("admin_oauth")?.value === "1";
    function oauthRedirect(path: string) {
      const redirectResponse = redirectTo(path);
      redirectResponse.cookies.delete({ name: "admin_oauth", path: "/dashboard" });
      return redirectResponse;
    }
    if (providerError || !code) return oauthRedirect(adminLogin ? "/admin/login?error=oauth_callback" : "/auth?error=oauth_callback");
    const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
    if (exchangeError) {
      console.error("Supabase OAuth callback failed:", exchangeError.code ?? exchangeError.name);
      return oauthRedirect(adminLogin ? "/admin/login?error=oauth_callback" : "/auth?error=oauth_callback");
    }
    return oauthRedirect(adminLogin ? "/admin" : "/dashboard");
  }

  if (isDashboard) {
    if (error && !isUnauthenticated(error)) {
      console.error("Supabase session verification failed:", error.name);
      return new NextResponse("인증 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.", { status: 503 });
    }
    if (!data?.claims?.sub) return redirectTo("/auth");
    response.headers.set("Cache-Control", "private, no-store");
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
