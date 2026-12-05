import {
  CUSTOM_BACKGROUND_HEIGHT,
  CUSTOM_BACKGROUND_WIDTH,
  checkDimensions,
  checkInputSize,
  coverCrop,
  encodeWithinBudget,
  inspectImageBytes,
  type CustomImageRefusal,
} from "@/lib/call-background-custom";
import { jpegDataUrlBytes } from "@/lib/call-background-image";

/**
 * The browser half of "Your photo" (rules in call-background-custom.ts): turns a picked file into the small JPEG that
 * is kept on this device and handed to Daily. Everything happens in this page: the file is read with
 * `arrayBuffer()`, checked from its bytes, decoded by the browser (`createImageBitmap`, EXIF orientation applied),
 * drawn centre-cropped onto a 1280x720 canvas and re-encoded (`toDataURL("image/jpeg")`), which drops all metadata
 * (EXIF, GPS). No network request of any kind is made here; never throws.
 */

export type ProcessedCustomBackground = { ok: true; jpeg: ArrayBuffer } | { ok: false; reason: CustomImageRefusal };

export async function processCustomBackgroundFile(file: Blob): Promise<ProcessedCustomBackground> {
  const sizeRefusal = checkInputSize(file.size);
  if (sizeRefusal) return { ok: false, reason: sizeRefusal };
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  const inspection = inspectImageBytes(bytes);
  if (!inspection.ok) return inspection;

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(new Blob([bytes as BlobPart]), { imageOrientation: "from-image" });
  } catch {
    // Most often a HEIC photo in a browser that can't open HEIC.
    return { ok: false, reason: "unreadable" };
  }
  try {
    const decodedRefusal = checkDimensions(bitmap.width, bitmap.height);
    if (decodedRefusal) return { ok: false, reason: decodedRefusal };
    const canvas = drawCover(bitmap);
    if (!canvas) return { ok: false, reason: "failed" };
    const result = encodeWithinBudget((quality) => jpegDataUrlBytes(canvas.toDataURL("image/jpeg", quality)));
    // Free the canvas's memory now rather than whenever it is collected.
    canvas.width = 0;
    canvas.height = 0;
    return result ? { ok: true, jpeg: result.bytes } : { ok: false, reason: "failed" };
  } catch {
    return { ok: false, reason: "failed" };
  } finally {
    bitmap.close();
  }
}

/** Centre crop to 16:9, scaled down in halving steps first so a large photo doesn't come out jagged. */
function drawCover(bitmap: ImageBitmap): HTMLCanvasElement | null {
  const { sx, sy, sw, sh } = coverCrop(bitmap.width, bitmap.height);
  let source: CanvasImageSource = bitmap;
  let srcX = sx;
  let srcY = sy;
  let srcW = sw;
  let srcH = sh;
  while (srcW / 2 >= CUSTOM_BACKGROUND_WIDTH && srcH / 2 >= CUSTOM_BACKGROUND_HEIGHT) {
    const step = document.createElement("canvas");
    step.width = Math.round(srcW / 2);
    step.height = Math.round(srcH / 2);
    const ctx = step.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, srcX, srcY, srcW, srcH, 0, 0, step.width, step.height);
    if (source instanceof HTMLCanvasElement) {
      source.width = 0;
      source.height = 0;
    }
    source = step;
    srcX = 0;
    srcY = 0;
    srcW = step.width;
    srcH = step.height;
  }
  const canvas = document.createElement("canvas");
  canvas.width = CUSTOM_BACKGROUND_WIDTH;
  canvas.height = CUSTOM_BACKGROUND_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  // JPEG has no transparency: a see-through PNG/WebP sits on a neutral grey instead of black.
  ctx.fillStyle = "#8a929c";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, srcX, srcY, srcW, srcH, 0, 0, canvas.width, canvas.height);
  if (source instanceof HTMLCanvasElement) {
    source.width = 0;
    source.height = 0;
  }
  return canvas;
}

/** A `data:image/jpeg` URL of the kept photo, for the picker's thumbnail (no blob URL to revoke, nothing fetched). */
export function customBackgroundPreviewUrl(jpeg: ArrayBuffer): string {
  const bytes = new Uint8Array(jpeg);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/jpeg;base64,${btoa(binary)}`;
}
