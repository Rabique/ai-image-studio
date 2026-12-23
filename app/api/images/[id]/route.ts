import { isUnauthenticated } from "../../../../lib/supabase/auth-errors";
import { getSupabaseServerClient } from "../../../../lib/supabase/server";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return new Response("Not found", { status: 404 });
  }
  const supabase = await getSupabaseServerClient();
  const { data: auth, error: authError } = await supabase.auth.getClaims();
  if (authError && !isUnauthenticated(authError)) {
    console.error("Session verification failed:", authError.name);
    return new Response("Session verification failed", { status: 503 });
  }
  if (authError || !auth?.claims?.sub) return new Response("Unauthorized", { status: 401 });
  const { data, error } = await supabase.from("generated_images").select("storage_path").eq("id", id).maybeSingle();
  if (error) {
    console.error("Image metadata lookup failed:", error.message);
    return new Response("Image lookup failed", { status: 500 });
  }
  if (!data) return new Response("Not found", { status: 404 });
  const { data: image, error: downloadError } = await supabase.storage.from("generated-images").download(data.storage_path);
  if (downloadError) {
    console.error("Image download failed:", downloadError.message);
    return new Response("Image download failed", { status: 500 });
  }
  return new Response(image, { headers: {
    "Content-Type": image.type,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}
