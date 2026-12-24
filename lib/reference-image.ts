import { maxReferenceBytes } from "./image-generation";

const maxUploadBytes = 10_000_000;
const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
const qualities = [0.95, 0.85, 0.75];

export async function prepareReferenceImage(file: File): Promise<File> {
  if (!allowedTypes.includes(file.type) || file.size === 0 || file.size > maxUploadBytes) {
    throw new Error("10MB 이하의 PNG, JPEG 또는 WebP 파일을 선택해 주세요.");
  }
  if (file.size <= maxReferenceBytes) return file;

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new Error("이미지를 열 수 없습니다. 다른 이미지를 선택해 주세요.");
    }
    if (!image.naturalWidth || !image.naturalHeight) {
      throw new Error("이미지 크기를 확인하지 못했습니다.");
    }

    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("이 브라우저에서는 이미지를 압축할 수 없습니다.");

    let scale = Math.min(1, 4096 / Math.max(image.naturalWidth, image.naturalHeight));
    for (let attempt = 0; attempt < 12; attempt++) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);

      for (const quality of qualities) {
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality));
        if (!blob || blob.type !== "image/webp" || blob.size === 0) {
          throw new Error("이 브라우저에서는 이미지를 WebP로 압축할 수 없습니다.");
        }
        if (blob.size <= maxReferenceBytes) {
          return new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.webp`, { type: blob.type });
        }
      }
      scale *= 0.8;
    }
    throw new Error("이미지를 900KB 이하로 압축하지 못했습니다. 다른 이미지를 선택해 주세요.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
