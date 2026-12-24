import { randomUUID } from "node:crypto";
import { imageQualities } from "../../../lib/image-generation";
import { deleteR2Object, uploadR2Object, validateR2Configuration } from "../../../lib/r2";
import { isUnauthenticated } from "../../../lib/supabase/auth-errors";
import { getSupabaseAdminClient } from "../../../lib/supabase/admin";
import { getSupabaseServerClient } from "../../../lib/supabase/server";
import { checkGenerationRateLimit } from "../../../lib/upstash/rate-limit";

export const maxDuration = 300;

const sizes: Record<string, string> = {
  "1:1": "1024x1024",
  "2:3": "1664x2496",
  "3:2": "2496x1664",
  "9:16": "1440x2560",
  "16:9": "2560x1440",
};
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

  let predictionId = "";
  let reservationId: string | null = null;
  let reservationCommitted = false;
  let uploadedPath: string | null = null;
  let databaseOutcomeUncertain = false;
  try {
    let rateLimit: Awaited<ReturnType<typeof checkGenerationRateLimit>>;
    try {
      rateLimit = await checkGenerationRateLimit(userId);
    } catch (error) {
      console.error("Upstash generation rate limit failed:", error instanceof Error ? error.message : "unknown error");
      return reply("요청 한도를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.", 503);
    }
    if (!rateLimit.allowed) {
      return Response.json(
        {
          error: rateLimit.minuteAllowed
            ? "하루 이미지 생성 요청 한도(30회)에 도달했습니다. UTC 기준 다음 날 다시 시도해 주세요."
            : "분당 이미지 생성 요청 한도(3회)에 도달했습니다. 잠시 후 다시 시도해 주세요.",
        },
        { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(rateLimit.retryAfterSeconds) } },
      );
    }

    const { data: reservation, error: reservationError } = await getSupabaseAdminClient().rpc(
      "reserve_generation_credits",
      { p_user_id: userId, p_quality: quality },
    );
    if (reservationError) {
      console.error("Generation credit reservation failed:", reservationError.message);
      return reply("크레딧을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.", 503);
    }
    if (reservation?.status === "insufficient_credits") {
      return reply(
        `크레딧이 부족합니다. ${reservation.required}크레딧이 필요하고 현재 잔액은 ${reservation.balance}크레딧입니다.`,
        402,
      );
    }
    if (reservation?.status === "high_limit") {
      return reply("High 품질은 Premium 구독 주기 또는 단품 구매마다 5회까지 이용할 수 있습니다.", 403);
    }
    if (reservation?.status !== "reserved" || !reservation.id) {
      console.error("Unexpected generation credit reservation response:", reservation);
      return reply("크레딧을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.", 503);
    }
    reservationId = reservation.id;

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
      uploadedPath = path;
    } catch (error) {
      console.error("R2 upload failed; object may need cleanup:", path);
      throw error;
    }
    const { data: imageRecorded, error: recordError } = await getSupabaseAdminClient().rpc(
      "record_generated_image_with_credits",
      {
        p_reservation_id: reservationId,
        p_image: {
        id, user_id: userId, storage_path: path, prompt: prompt.trim(), mode, aspect_ratio: ratio,
        storage_provider: "r2", provider_output_url: outputUrl.toString(), prediction_id: predictionId,
        resolution: sizes[ratio], quality, content_type: contentType, size_bytes: bytes.length,
        },
      }
    );
    if (recordError) {
      databaseOutcomeUncertain = true;
      console.error("Image metadata and credit finalization outcome is uncertain; reconcile R2 object:", path, recordError.message);
      throw new Error("Image metadata and credit finalization failed.");
    }
    if (!imageRecorded) {
      throw new Error("Image metadata and credit reservation could not be finalized.");
    }
    uploadedPath = null;
    reservationCommitted = true;
    return Response.json({ id }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Image generation failed:", error instanceof Error ? error.message : "unknown error");
    return reply(`작업 또는 저장에 실패했습니다. ${predictionId ? `Replicate 작업 ${predictionId}를 확인하세요.` : "요청이 접수되었을 수 있으므로 Replicate에서 과금 여부를 확인하세요."} 자동 재시도하지 마세요.`, 502);
  } finally {
    if (uploadedPath && !databaseOutcomeUncertain) {
      try {
        await deleteR2Object(uploadedPath);
      } catch (error) {
        console.error("R2 image cleanup failed:", uploadedPath, error instanceof Error ? error.message : "unknown error");
      }
    }
    if (reservationId && !reservationCommitted) {
      try {
        const { error: releaseError } = await getSupabaseAdminClient().rpc(
          "release_generation_credit_reservation",
          { p_reservation_id: reservationId },
        );
        if (releaseError) console.error("Generation credit release failed:", releaseError.message);
      } catch (error) {
        console.error("Generation credit release failed:", error instanceof Error ? error.message : "unknown error");
      }
    }
  }
}
