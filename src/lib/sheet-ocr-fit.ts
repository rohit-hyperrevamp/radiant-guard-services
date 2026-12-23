/**
 * The sheet reader runs as a Vercel function, which refuses any request body over 4.5 MB
 * ("413 Request Entity Too Large"). Phone-camera photos scanned at full size can pass that,
 * so every image is shrunk in the browser until the whole request fits (owner 22-Dec: staff
 * uploads from phones failed while small computer files worked).
 */

/** Room for all images in one request, in data-URL characters (rest of the body is small). */
export const SHEET_OCR_IMAGE_BUDGET = 3_600_000;

/** Quality / size steps tried in order until an image fits its share of the budget. */
export const FIT_STEPS: ReadonlyArray<{ maxDim: number; quality: number }> = [
  { maxDim: 2200, quality: 0.88 },
  { maxDim: 2200, quality: 0.8 },
  { maxDim: 1900, quality: 0.8 },
  { maxDim: 1700, quality: 0.75 },
  { maxDim: 1500, quality: 0.72 },
  { maxDim: 1300, quality: 0.7 },
  { maxDim: 1100, quality: 0.65 },
];

/** Each image's share of the budget. */
export function perImageBudget(count: number, budget = SHEET_OCR_IMAGE_BUDGET): number {
  return Math.floor(budget / Math.max(1, count));
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image"));
    img.src = dataUrl;
  });
}

/** Re-encode one image smaller (JPEG) until it is at most `maxChars` long. */
export async function fitImageDataUrl(dataUrl: string, maxChars: number): Promise<string> {
  if (dataUrl.length <= maxChars || typeof document === "undefined") return dataUrl;
  let img: HTMLImageElement;
  try {
    img = await loadImage(dataUrl);
  } catch {
    throw new Error(
      "This photo could not be prepared for reading. Take the photo again or save it as JPG, then retry.",
    );
  }
  const longSide = Math.max(img.naturalWidth, img.naturalHeight) || 1;
  let last = dataUrl;
  for (const step of FIT_STEPS) {
    const scale = Math.min(1, step.maxDim / longSide);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) break;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    last = canvas.toDataURL("image/jpeg", step.quality);
    if (last.length <= maxChars) return last;
  }
  if (last.length <= maxChars) return last;
  throw new Error("This photo is too large to read. Take it again a little closer, then retry.");
}

/** Shrink every image of a reader request so the whole body stays under the server limit. */
export async function fitSheetOcrPayload<T extends { imageDataUrl?: string; imageDataUrls?: string[] }>(
  payload: T,
): Promise<T> {
  const count = (payload.imageDataUrl ? 1 : 0) + (payload.imageDataUrls?.length ?? 0);
  if (!count) return payload;
  const share = perImageBudget(count);
  const out = { ...payload };
  if (payload.imageDataUrl) out.imageDataUrl = await fitImageDataUrl(payload.imageDataUrl, share);
  if (payload.imageDataUrls)
    out.imageDataUrls = await Promise.all(payload.imageDataUrls.map((u) => fitImageDataUrl(u, share)));
  return out;
}

export async function imageSize(dataUrl: string): Promise<{ width: number; height: number }> {
  const img = await loadImage(dataUrl);
  return { width: img.naturalWidth, height: img.naturalHeight };
}

/** Turn an image clockwise by quarter turns (and optionally shrink it). */
export async function turnImageDataUrl(
  dataUrl: string,
  turn: 0 | 90 | 180 | 270,
  maxDim = Infinity,
  quality = 0.93,
): Promise<string> {
  const img = await loadImage(dataUrl);
  const scale = Math.min(1, maxDim / (Math.max(img.naturalWidth, img.naturalHeight) || 1));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = turn % 180 ? h : w;
  canvas.height = turn % 180 ? w : h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((turn * Math.PI) / 180);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  return canvas.toDataURL("image/jpeg", quality);
}
