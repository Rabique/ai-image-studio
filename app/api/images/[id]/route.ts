import { createR2ReadUrl } from "../../../../lib/r2";
import { isUnauthenticated } from "../../../../lib/supabase/auth-errors";
import { getSupabaseServerClient } from "../../../../lib/supabase/server";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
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
  const { data, error } = await supabase.from("generated_images").select("storage_path, storage_provider")
    .eq("id", id).eq("user_id", auth.claims.sub).maybeSingle();
  if (error) {
    console.error("Image metadata lookup failed:", error.message);
    return new Response("Image lookup failed", { status: 500 });
  }
  if (!data) return new Response("Not found", { status: 404 });
  const download = new URL(request.url).searchParams.get("download") === "1";
  if (data.storage_provider === "r2") {
    const expectedPrefix = `${auth.claims.sub}/${id.toLowerCase()}`;
    if (!["png", "jpg", "webp"].some((extension) => data.storage_path === `${expectedPrefix}.${extension}`)) {
      console.error("Invalid R2 image path:", id);
      return new Response("Image lookup failed", { status: 500 });
    }
    try {
      const location = await createR2ReadUrl(data.storage_path, download);
      return new Response(null, { status: 307, headers: { Location: location, "Cache-Control": "private, no-store" } });
    } catch (signError) {
      console.error("R2 image access failed:", signError instanceof Error ? signError.message : "unknown error");
      return new Response("Image access failed", { status: 503 });
    }
  }
  if (data.storage_provider !== "supabase") {
    console.error("Unknown image storage provider:", data.storage_provider);
    return new Response("Image lookup failed", { status: 500 });
  }
  const { data: image, error: downloadError } = await supabase.storage.from("generated-images").download(data.storage_path);
  if (downloadError) {
    console.error("Image download failed:", downloadError.message);
    return new Response("Image download failed", { status: 500 });
  }
  return new Response(image, { headers: {
    "Content-Type": image.type,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    ...(download ? { "Content-Disposition": "attachment" } : {}),
  } });
}
