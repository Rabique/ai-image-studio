import { randomUUID } from "node:crypto";
import { imageQualities } from "../../../lib/image-generation";
import { deleteR2Object, uploadR2Object, validateR2Configuration } from "../../../lib/r2";
import { isUnauthenticated } from "../../../lib/supabase/auth-errors";
import { getSupabaseAdminClient } from "../../../lib/supabase/admin";
import { getSupabaseServerClient } from "../../../lib/supabase/server";

export const maxDuration = 300;

const sizes: Record<string, string> = {
  "1:1": "1024x1024",
  "2:3": "1664x2496",
  "3:2": "2496x1664",
  "16:9": "2560x1440",
};
const activeUsers = new Set<string>();
const maxReferenceBytes = 900_000;
const maxOutputBytes = 20 * 1024 * 1024;
const fileTypes = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
]);

function reply(error: string, status: number) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

function validImage(bytes: Buffer, type: string) {
  if (type === "image/png") return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (type === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return type === "image/webp" && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
}

type Prediction = { id: string; status: string; output?: unknown };

export async function POST(request: Request) {
  const url = new URL(request.url);
  if (request.headers.get("origin") !== url.origin) {
    return reply("허용되지 않은 요청입니다.", 403);
  }
  const length = Number(request.headers.get("content-length"));
  if (!Number.isFinite(length) || length <= 0 || length > maxReferenceBytes + 30_000) {
    return reply("요청 크기가 너무 큽니다.", 413);
  }

  const supabase = await getSupabaseServerClient();
  const { data: auth, error: authError } = await supabase.auth.getClaims();
  if (authError && !isUnauthenticated(authError)) {
    console.error("Session verification failed:", authError.name);
    return reply("로그인 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.", 503);
  }
  if (authError || !auth?.claims?.sub) return reply("로그인이 필요합니다.", 401);
  const userId = auth.claims.sub;
  if (activeUsers.has(userId)) return reply("이전 작업이 진행 중입니다. 완료될 때까지 기다려 주세요.", 409);

  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) return reply("Replicate API 토큰이 설정되지 않았습니다.", 503);
  try {
    validateR2Configuration();
  } catch (error) {
    console.error("R2 configuration error:", error instanceof Error ? error.message : "unknown error");
    return reply("이미지 저장소가 설정되지 않았습니다.", 503);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return reply("요청 형식이 올바르지 않습니다.", 400);
  }
  const prompt = form.get("prompt");
  const mode = form.get("mode");
  const ratio = form.get("ratio");
  const quality = form.get("quality");
  const image = form.get("image");
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 500 ||
      (mode !== "create" && mode !== "edit") ||
      typeof ratio !== "string" || !Object.hasOwn(sizes, ratio) ||
      typeof quality !== "string" || !imageQualities.some((option) => option === quality)) {
    return reply("프롬프트와 출력 설정을 확인해 주세요.", 400);
  }
  let reference: string | undefined;
  if (mode === "edit") {
    if (!(image instanceof File) || !fileTypes.has(image.type) || image.size === 0 || image.size > maxReferenceBytes) {
      return reply("편집에는 900KB 이하의 PNG, JPEG 또는 WebP 이미지가 필요합니다.", 400);
    }
    const bytes = Buffer.from(await image.arrayBuffer());
    if (!validImage(bytes, image.type)) return reply("올바른 이미지 파일이 아닙니다.", 400);
    reference = `data:${image.type};base64,${bytes.toString("base64")}`;
  }

  // Keep the lock until the prediction and storage operation complete.
  if (activeUsers.has(userId)) return reply("이전 작업이 진행 중입니다. 완료될 때까지 기다려 주세요.", 409);

  activeUsers.add(userId);
  let predictionId = "";
  let reservationId: string | null = null;
  let quotaCommitted = false;
  try {
    let reservation: {
      data: { status: "reserved"; id: string } | { status: "user_limit" | "global_limit" | "unauthenticated" } | null;
      error: { message: string } | null;
    };
    try {
      reservation = await getSupabaseAdminClient().rpc("reserve_image_generation", { p_user_id: userId });
    } catch (error) {
      console.error("Image generation quota reservation failed:", error instanceof Error ? error.message : "unknown error");
      return reply("이미지 생성 한도를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.", 503);
    }
    if (reservation.error) {
      console.error("Image generation quota reservation failed:", reservation.error.message);
      return reply("이미지 생성 한도를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.", 503);
    }
    if (reservation.data?.status === "user_limit") {
      return reply("하루 이미지 생성 한도(계정당 5회)에 도달했습니다. 내일 다시 시도해 주세요.", 429);
    }
    if (reservation.data?.status === "global_limit") {
      return reply("오늘 서비스 전체 생성 한도에 도달했습니다. 내일 다시 시도해 주세요.", 429);
    }
    if (reservation.data?.status !== "reserved" || !reservation.data.id) {
      console.error("Unexpected image generation quota response:", reservation.data);
      return reply("이미지 생성 한도를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.", 503);
    }
    reservationId = reservation.data.id;

    const deadline = Date.now() + 240_000;
    const response = await fetch("https://api.replicate.com/v1/models/ideogram-ai/ideogram-4-6/predictions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Cancel-After": "5m" },
      body: JSON.stringify({ input: {
        prompt: prompt.trim(), size: sizes[ratio], quality, num_images: 1,
        ...(reference ? { images: [reference] } : {}),
      } }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      console.error("Replicate prediction creation failed:", response.status);
      return reply("Replicate 요청이 실패했습니다. 요청 결과와 과금 여부를 Replicate에서 확인하세요.", 502);
    }
    let prediction = await response.json() as Prediction;
    if (!/^[a-z0-9]+$/.test(prediction.id)) throw new Error("Invalid prediction ID");
    predictionId = prediction.id;
    while (prediction.status === "starting" || prediction.status === "processing") {
      if (Date.now() >= deadline) {
        return reply(`작업이 아직 완료되지 않았습니다. Replicate에서 작업 ${predictionId}의 상태와 과금을 확인하세요. 자동 재시도하지 마세요.`, 504);
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const status = await fetch(`https://api.replicate.com/v1/predictions/${predictionId}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
      if (!status.ok) throw new Error(`Prediction status HTTP ${status.status}`);
      prediction = await status.json() as Prediction;
    }
    if (prediction.status !== "succeeded" || !Array.isArray(prediction.output) ||
        prediction.output.length !== 1 || typeof prediction.output[0] !== "string") {
      return reply(`이미지 생성이 완료되지 않았습니다. Replicate 작업 ${predictionId}를 확인하세요.`, 502);
    }
    const outputUrl = new URL(prediction.output[0]);
    if (outputUrl.protocol !== "https:" || !(outputUrl.hostname === "replicate.delivery" || outputUrl.hostname.endsWith(".replicate.delivery"))) {
      throw new Error("Unexpected output URL");
    }
    const output = await fetch(outputUrl, { redirect: "error", signal: AbortSignal.timeout(30_000) });
    if (!output.ok || !output.body) throw new Error(`Output download HTTP ${output.status}`);
    const contentType = output.headers.get("content-type")?.split(";")[0] ?? "";
    const extension = fileTypes.get(contentType);
    if (!extension) throw new Error("Unsupported output type");
    const reader = output.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxOutputBytes) {
        await reader.cancel();
        throw new Error("Output exceeds storage limit");
      }
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks);
    if (!validImage(bytes, contentType)) throw new Error("Invalid output image");
    const id = randomUUID();
    const path = `${userId}/${id}.${extension}`;
    try {
      await uploadR2Object(path, bytes, contentType);
    } catch (error) {
      console.error("R2 upload failed; object may need cleanup:", path);
      throw error;
    }
    try {
      const { error: insertError, status: insertStatus } = await supabase.from("generated_images").insert({
        id, user_id: userId, storage_path: path, prompt: prompt.trim(), mode, aspect_ratio: ratio,
        storage_provider: "r2", provider_output_url: outputUrl.toString(), prediction_id: predictionId,
        resolution: sizes[ratio], quality, content_type: contentType, size_bytes: bytes.length,
      });
      if (insertError) {
        if ([400, 401, 403, 409, 422].includes(insertStatus)) {
          try {
            await deleteR2Object(path);
          } catch (cleanupError) {
            console.error("R2 image cleanup failed:", path, cleanupError instanceof Error ? cleanupError.message : "unknown error");
          }
        } else {
          console.error("Metadata insert outcome uncertain; R2 object needs reconciliation:", path);
        }
        throw new Error(`Metadata insert: ${insertError.message}`);
      }
    } catch (error) {
      console.error("R2 metadata operation failed:", path);
      throw error;
    }
    const { data: quotaFinalized, error: quotaFinalizeError } = await getSupabaseAdminClient().rpc(
      "finish_image_generation",
      { p_attempt_id: reservationId, p_succeeded: true },
    );
    if (quotaFinalizeError || !quotaFinalized) {
      throw new Error(`Image generation quota finalization failed: ${quotaFinalizeError?.message ?? "reservation not found"}`);
    }
    quotaCommitted = true;
    return Response.json({ id }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Image generation failed:", error instanceof Error ? error.message : "unknown error");
    return reply(`작업 또는 저장에 실패했습니다. ${predictionId ? `Replicate 작업 ${predictionId}를 확인하세요.` : "요청이 접수되었을 수 있으므로 Replicate에서 과금 여부를 확인하세요."} 자동 재시도하지 마세요.`, 502);
  } finally {
    if (reservationId && !quotaCommitted) {
      try {
        const { error: releaseError } = await getSupabaseAdminClient().rpc(
          "finish_image_generation",
          { p_attempt_id: reservationId, p_succeeded: false },
        );
        if (releaseError) console.error("Image generation quota release failed:", releaseError.message);
      } catch (error) {
        console.error("Image generation quota release failed:", error instanceof Error ? error.message : "unknown error");
      }
    }
    activeUsers.delete(userId);
  }
}
