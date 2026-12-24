import { createR2ReadUrl, deleteR2Object } from "../../../../lib/r2";
import { getSupabaseAdminClient } from "../../../../lib/supabase/admin";
import { isUnauthenticated } from "../../../../lib/supabase/auth-errors";
import { getSupabaseServerClient } from "../../../../lib/supabase/server";

function validR2Path(path: string, userId: string, imageId: string) {
  const expectedPrefix = `${userId}/${imageId.toLowerCase()}`;
  return ["png", "jpg", "webp"].some((extension) => path === `${expectedPrefix}.${extension}`);
}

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
    if (!validR2Path(data.storage_path, auth.claims.sub, id)) {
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

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return new Response("허용되지 않은 요청입니다.", { status: 403 });
  }
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return new Response("이미지를 찾을 수 없습니다.", { status: 404 });
  }
  const supabase = await getSupabaseServerClient();
  const { data: auth, error: authError } = await supabase.auth.getClaims();
  if (authError && !isUnauthenticated(authError)) {
    console.error("Session verification failed:", authError.name);
    return new Response("로그인 상태를 확인하지 못했습니다.", { status: 503 });
  }
  if (authError || !auth?.claims?.sub) return new Response("로그인이 필요합니다.", { status: 401 });
  const userId = auth.claims.sub;
  const { data, error } = await supabase.from("generated_images").select("storage_path, storage_provider")
    .eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) {
    console.error("Image metadata lookup failed:", error.message);
    return new Response("이미지 정보를 확인하지 못했습니다.", { status: 500 });
  }
  if (!data) return new Response("이미지를 찾을 수 없습니다.", { status: 404 });

  let admin: ReturnType<typeof getSupabaseAdminClient>;
  try {
    admin = getSupabaseAdminClient();
  } catch (configError) {
    console.error("Image deletion configuration failed:", configError instanceof Error ? configError.message : "unknown error");
    return new Response("이미지 삭제를 준비하지 못했습니다. 다시 시도해 주세요.", { status: 503 });
  }

  if (data.storage_provider === "r2") {
    if (!validR2Path(data.storage_path, userId, id)) {
      console.error("Invalid R2 image path:", id);
      return new Response("이미지 경로를 확인하지 못했습니다.", { status: 500 });
    }
    try {
      await deleteR2Object(data.storage_path);
    } catch (deleteError) {
      console.error("R2 image deletion failed:", deleteError instanceof Error ? deleteError.message : "unknown error");
      return new Response("이미지 파일을 삭제하지 못했습니다. 다시 시도해 주세요.", { status: 503 });
    }
  } else if (data.storage_provider === "supabase") {
    if (!data.storage_path.startsWith(`${userId}/`)) {
      console.error("Invalid Supabase image path:", id);
      return new Response("이미지 경로를 확인하지 못했습니다.", { status: 500 });
    }
    try {
      const { error: deleteError } = await admin.storage.from("generated-images").remove([data.storage_path]);
      if (deleteError) {
        console.error("Supabase image deletion failed:", deleteError.message);
        return new Response("이미지 파일을 삭제하지 못했습니다. 다시 시도해 주세요.", { status: 503 });
      }
    } catch (deleteError) {
      console.error("Supabase image deletion failed:", deleteError instanceof Error ? deleteError.message : "unknown error");
      return new Response("이미지 파일을 삭제하지 못했습니다. 다시 시도해 주세요.", { status: 503 });
    }
  } else {
    console.error("Unknown image storage provider:", data.storage_provider);
    return new Response("이미지 저장소를 확인하지 못했습니다.", { status: 500 });
  }

  try {
    const { data: deleted, error: deleteError } = await admin.from("generated_images")
      .delete().eq("id", id).eq("user_id", userId)
      .eq("storage_path", data.storage_path).eq("storage_provider", data.storage_provider)
      .select("id").maybeSingle();
    if (deleteError) {
      console.error("Image metadata deletion failed:", deleteError.message);
      return new Response("이미지 정보 삭제를 완료하지 못했습니다. 다시 시도해 주세요.", { status: 503 });
    }
    if (!deleted) {
      return new Response("이미지가 이미 삭제되었거나 변경되었습니다. 보관함을 새로고침해 주세요.", { status: 404 });
    }
  } catch (deleteError) {
    console.error("Image metadata deletion failed:", deleteError instanceof Error ? deleteError.message : "unknown error");
    return new Response("이미지 정보 삭제를 완료하지 못했습니다. 다시 시도해 주세요.", { status: 503 });
  }
  return new Response(null, { status: 204 });
}
