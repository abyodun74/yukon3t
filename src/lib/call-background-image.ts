import {
  linearGradientLine,
  presetForId,
  stopOffsets,
  type CallBackgroundId,
  type CallBackgroundPaint,
} from "@/lib/call-background";

/**
 * Draws one of our call backgrounds (call-background.ts) as a JPEG on this device and hands back its bytes for
 * Daily's `background-image` processor (`config.source` as an ArrayBuffer). No image file is shipped or fetched:
 * an ArrayBuffer crosses into Daily's iframe by postMessage and is written straight into the processor, so there is
 * no URL, no CORS and no network request for the picture. Browser-only; never throws (null = couldn't draw).
 */

const WIDTH = 1280;
const HEIGHT = 720;
const cache = new Map<string, ArrayBuffer>();

export function paintCallBackground(ctx: CanvasRenderingContext2D, paint: CallBackgroundPaint, w: number, h: number) {
  if (paint.kind === "solid") {
    ctx.fillStyle = paint.color;
  } else if (paint.kind === "linear") {
    const { x0, y0, x1, y1 } = linearGradientLine(paint.angle, w, h);
    const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
    stopOffsets(paint.stops.length).forEach((offset, i) => gradient.addColorStop(offset, paint.stops[i]));
    ctx.fillStyle = gradient;
  } else {
    // circle farthest-corner at the centre, like the swatch's CSS.
    const radius = Math.hypot(w / 2, h / 2);
    const gradient = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, radius);
    stopOffsets(paint.stops.length).forEach((offset, i) => gradient.addColorStop(offset, paint.stops[i]));
    ctx.fillStyle = gradient;
  }
  ctx.fillRect(0, 0, w, h);
}

/** The bytes of a canvas's `data:image/jpeg;base64,` URL; null for anything else (a browser that fell back to PNG). */
export function jpegDataUrlBytes(dataUrl: string): ArrayBuffer | null {
  const comma = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:image/jpeg;base64,") || comma < 0) return null;
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/** A fresh copy each time (the processor may keep what it is given). */
export function renderCallBackgroundImage(id: CallBackgroundId): ArrayBuffer | null {
  const preset = presetForId(id);
  if (!preset || typeof document === "undefined") return null;
  const cached = cache.get(preset.key);
  if (cached) return cached.slice(0);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    paintCallBackground(ctx, preset.paint, WIDTH, HEIGHT);
    const bytes = jpegDataUrlBytes(canvas.toDataURL("image/jpeg", 0.9));
    if (!bytes || bytes.byteLength === 0) return null;
    cache.set(preset.key, bytes);
    return bytes.slice(0);
  } catch {
    return null;
  }
}
