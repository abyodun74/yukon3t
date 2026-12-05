/**
 * "Your photo" as a video background (2026-12-05): rules for a picture the person picks from their own computer.
 * Pure and client-safe (no DOM); the browser halves are call-background-custom-image.ts (decode, crop, re-encode) and
 * call-background-custom-store.ts (kept in IndexedDB on this device). Read call-background.ts first.
 *
 * Privacy: the picked file is never uploaded, posted or fetched anywhere. It is read in the page, checked here, decoded
 * by the browser, drawn onto a 1280x720 canvas and re-encoded as a fresh JPEG (which carries no EXIF, so the camera's
 * location and other metadata are gone), and only those bytes are kept and handed to Daily's processor as an
 * ArrayBuffer, exactly like our own drawn backgrounds. The original file is not kept.
 *
 * Checks, in order (each one a reason the picker words for the person; the current choice never changes on a refusal):
 * - size: at most CUSTOM_BACKGROUND_MAX_INPUT_BYTES, not empty;
 * - type from the file's first bytes (never the name or the reported type): JPEG, PNG, WebP or HEIC/HEIF only, so
 *   SVG (script, external references), GIF and anything else is refused;
 * - still pictures only: animated PNG (acTL), animated WebP (VP8X flag / ANIM), HEIF image sequences are refused;
 * - pixel size read from the header BEFORE decoding (a small file can claim a huge picture: a decompression bomb):
 *   at most CUSTOM_BACKGROUND_MAX_SIDE per side and CUSTOM_BACKGROUND_MAX_PIXELS in all, at least
 *   CUSTOM_BACKGROUND_MIN_SIDE; a header we can't read is refused.
 */

export const CUSTOM_BACKGROUND_MAX_INPUT_BYTES = 15 * 1024 * 1024;
export const CUSTOM_BACKGROUND_MAX_SIDE = 12_000;
export const CUSTOM_BACKGROUND_MAX_PIXELS = 50_000_000;
export const CUSTOM_BACKGROUND_MIN_SIDE = 64;

/** What Daily's processor gets: the call's video size, filled edge to edge (centre crop, never stretched). */
export const CUSTOM_BACKGROUND_WIDTH = 1280;
export const CUSTOM_BACKGROUND_HEIGHT = 720;

/** JPEG quality steps: the first result under the target wins; otherwise the smallest one under the hard cap. */
export const CUSTOM_BACKGROUND_QUALITIES = [0.85, 0.78, 0.7, 0.62, 0.54, 0.46] as const;
export const CUSTOM_BACKGROUND_TARGET_BYTES = 300 * 1024;
export const CUSTOM_BACKGROUND_HARD_CAP_BYTES = 450 * 1024;

/**
 * The file picker's accept list. The literal "image/*" must be in it (Capacitor's accept quirk, CLAUDE.md), and the
 * exact types help desktop file dialogs; the bytes are what is checked, not this.
 */
export const CUSTOM_BACKGROUND_ACCEPT = "image/*,image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif";

export type CustomImageFormat = "jpeg" | "png" | "webp" | "heic";

export type CustomImageRefusal =
  /** Bigger than CUSTOM_BACKGROUND_MAX_INPUT_BYTES. */
  | "too_large"
  /** Not a JPEG/PNG/WebP/HEIC by its bytes (SVG, GIF, a document, a renamed file...). */
  | "unsupported"
  /** A moving picture (animated PNG/WebP, a HEIF sequence). */
  | "animated"
  /** More pixels than we will decode, or a side too small to be a background. */
  | "dimensions"
  /** Empty, cut short, a header that can't be read, or the browser couldn't open it. */
  | "unreadable"
  /** Decoded, but no picture came out of the re-encode within the size cap. */
  | "failed";

export function checkInputSize(size: number): CustomImageRefusal | null {
  if (!Number.isFinite(size) || size <= 0) return "unreadable";
  if (size > CUSTOM_BACKGROUND_MAX_INPUT_BYTES) return "too_large";
  return null;
}

const ascii = (b: Uint8Array, at: number, len: number) => {
  let s = "";
  for (let i = 0; i < len && at + i < b.length; i++) s += String.fromCharCode(b[at + i]);
  return s;
};
const u16be = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u32be = (b: Uint8Array, at: number) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
const u16le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u24le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const u32le = (b: Uint8Array, at: number) => u24le(b, at) + b[at + 3] * 0x1000000;

/** The format by the file's first bytes only. */
export function sniffImageFormat(b: Uint8Array): CustomImageFormat | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === "PNG" && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    return "png";
  }
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
  if (b.length >= 12 && ascii(b, 4, 4) === "ftyp" && HEIF_BRANDS.has(ascii(b, 8, 4))) return "heic";
  return null;
}

// Still-image HEIF brands, and the image-sequence ones (an animation or burst), which are refused.
const HEIF_STILL_BRANDS = ["heic", "heix", "heim", "heis", "mif1", "mif2"];
const HEIF_SEQUENCE_BRANDS = ["msf1", "hevc", "hevx", "hevm", "hevs"];
const HEIF_BRANDS = new Set([...HEIF_STILL_BRANDS, ...HEIF_SEQUENCE_BRANDS]);

type Header = { width: number; height: number; animated: boolean } | null;

function jpegHeader(b: Uint8Array): Header {
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    let marker = b[at + 1];
    // Fill bytes before a marker.
    while (marker === 0xff && at + 2 < b.length) {
      at++;
      marker = b[at + 1];
    }
    at += 2;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; // no length
    if (marker === 0xd9 || marker === 0xda) return null; // end, or scan data before any frame header
    if (at + 2 > b.length) return null;
    const len = u16be(b, at);
    if (len < 2) return null;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (at + 7 > b.length) return null;
      return { height: u16be(b, at + 3), width: u16be(b, at + 5), animated: false };
    }
    at += len;
  }
  return null;
}

function pngHeader(b: Uint8Array): Header {
  if (b.length < 24 || ascii(b, 12, 4) !== "IHDR") return null;
  const width = u32be(b, 16);
  const height = u32be(b, 20);
  // An animated PNG declares acTL before its first IDAT.
  let at = 8;
  let animated = false;
  while (at + 8 <= b.length) {
    const len = u32be(b, at);
    const type = ascii(b, at + 4, 4);
    if (type === "acTL") animated = true;
    if (type === "IDAT" || type === "IEND") break;
    at += 12 + len;
  }
  return { width, height, animated };
}

function webpHeader(b: Uint8Array): Header {
  let at = 12;
  let size: { width: number; height: number } | null = null;
  let animated = false;
  while (at + 8 <= b.length) {
    const type = ascii(b, at, 4);
    const len = u32le(b, at + 4);
    const data = at + 8;
    if (type === "VP8X" && data + 10 <= b.length) {
      if (b[data] & 0x02) animated = true;
      size = size ?? { width: u24le(b, data + 4) + 1, height: u24le(b, data + 7) + 1 };
    } else if (type === "VP8 " && data + 10 <= b.length) {
      if (b[data + 3] !== 0x9d || b[data + 4] !== 0x01 || b[data + 5] !== 0x2a) return null;
      size = size ?? { width: u16le(b, data + 6) & 0x3fff, height: u16le(b, data + 8) & 0x3fff };
    } else if (type === "VP8L" && data + 5 <= b.length) {
      if (b[data] !== 0x2f) return null;
      const bits = u32le(b, data + 1);
      size = size ?? { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    } else if (type === "ANIM" || type === "ANMF") {
      animated = true;
    }
    at = data + len + (len % 2);
  }
  return size ? { ...size, animated } : null;
}

function heifHeader(b: Uint8Array): Header {
  const major = ascii(b, 8, 4);
  const animated = HEIF_SEQUENCE_BRANDS.includes(major);
  // Image size boxes ('ispe': version/flags, width, height); a grid picture has one per tile and one for the whole,
  // so the largest counts.
  // Only inside the top-level 'meta' box: the compressed picture data could hold those four letters by chance.
  let start = -1;
  let end = -1;
  for (let at = 0; at + 8 <= b.length; ) {
    let size = u32be(b, at);
    const type = ascii(b, at + 4, 4);
    if (size === 1) {
      if (at + 16 > b.length) break;
      size = u32be(b, at + 8) * 0x100000000 + u32be(b, at + 12);
    } else if (size === 0) {
      size = b.length - at;
    }
    if (size < 8) break;
    if (type === "meta") {
      start = at + 8;
      end = Math.min(b.length, at + size);
      break;
    }
    at += size;
  }
  if (start < 0) return null;
  let width = 0;
  let height = 0;
  for (let i = start; i + 16 <= end; i++) {
    if (b[i] === 0x69 && b[i + 1] === 0x73 && b[i + 2] === 0x70 && b[i + 3] === 0x65) {
      const w = u32be(b, i + 8);
      const h = u32be(b, i + 12);
      if (w * h > width * height) {
        width = w;
        height = h;
      }
    }
  }
  return width > 0 && height > 0 ? { width, height, animated } : null;
}

export type ImageInspection =
  | { ok: true; format: CustomImageFormat; width: number; height: number }
  | { ok: false; reason: CustomImageRefusal };

/** Everything checked from the bytes before the browser is asked to decode anything. */
export function inspectImageBytes(bytes: Uint8Array): ImageInspection {
  const sizeRefusal = checkInputSize(bytes.length);
  if (sizeRefusal) return { ok: false, reason: sizeRefusal };
  const format = sniffImageFormat(bytes);
  if (!format) return { ok: false, reason: "unsupported" };
  let header: Header = null;
  try {
    header =
      format === "jpeg" ? jpegHeader(bytes) : format === "png" ? pngHeader(bytes) : format === "webp" ? webpHeader(bytes) : heifHeader(bytes);
  } catch {
    header = null;
  }
  if (!header) return { ok: false, reason: "unreadable" };
  if (header.animated) return { ok: false, reason: "animated" };
  const dimensionRefusal = checkDimensions(header.width, header.height);
  if (dimensionRefusal) return { ok: false, reason: dimensionRefusal };
  return { ok: true, format, width: header.width, height: header.height };
}

/** Also applied to what the browser actually decoded (after EXIF rotation). */
export function checkDimensions(width: number, height: number): CustomImageRefusal | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return "unreadable";
  if (width < CUSTOM_BACKGROUND_MIN_SIDE || height < CUSTOM_BACKGROUND_MIN_SIDE) return "dimensions";
  if (width > CUSTOM_BACKGROUND_MAX_SIDE || height > CUSTOM_BACKGROUND_MAX_SIDE) return "dimensions";
  if (width * height > CUSTOM_BACKGROUND_MAX_PIXELS) return "dimensions";
  return null;
}

/** The centred part of a w x h picture that fills dstW x dstH at the same aspect (cover: crop, never stretch). */
export function coverCrop(srcW: number, srcH: number, dstW = CUSTOM_BACKGROUND_WIDTH, dstH = CUSTOM_BACKGROUND_HEIGHT) {
  const scale = Math.max(dstW / srcW, dstH / srcH);
  const sw = Math.min(srcW, dstW / scale);
  const sh = Math.min(srcH, dstH / scale);
  return { sx: (srcW - sw) / 2, sy: (srcH - sh) / 2, sw, sh };
}

/**
 * Re-encodes at falling quality until the JPEG is under the target; if none is, the smallest under the hard cap;
 * null if none fits or the encoder gave nothing. `encode` must never throw (a throw counts as nothing).
 */
export function encodeWithinBudget(
  encode: (quality: number) => ArrayBuffer | null,
  {
    qualities = CUSTOM_BACKGROUND_QUALITIES,
    targetBytes = CUSTOM_BACKGROUND_TARGET_BYTES,
    hardCapBytes = CUSTOM_BACKGROUND_HARD_CAP_BYTES,
  }: { qualities?: readonly number[]; targetBytes?: number; hardCapBytes?: number } = {},
): { bytes: ArrayBuffer; quality: number } | null {
  let best: { bytes: ArrayBuffer; quality: number } | null = null;
  for (const quality of qualities) {
    let bytes: ArrayBuffer | null = null;
    try {
      bytes = encode(quality);
    } catch {
      bytes = null;
    }
    if (!bytes || bytes.byteLength === 0 || !isJpeg(new Uint8Array(bytes))) continue;
    if (bytes.byteLength <= targetBytes) return { bytes, quality };
    if (bytes.byteLength <= hardCapBytes && (!best || bytes.byteLength < best.bytes.byteLength)) best = { bytes, quality };
  }
  return best;
}

/** A whole JPEG: starts with SOI, ends with EOI. */
export function isJpeg(b: Uint8Array): boolean {
  return b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9;
}

// ---- What is kept on the device ----

export const CUSTOM_BACKGROUND_RECORD_VERSION = 1;

export type StoredCustomBackground = { v: typeof CUSTOM_BACKGROUND_RECORD_VERSION; jpeg: ArrayBuffer; savedAt: number };

export function customBackgroundRecord(jpeg: ArrayBuffer, now: number): StoredCustomBackground {
  return { v: CUSTOM_BACKGROUND_RECORD_VERSION, jpeg, savedAt: now };
}

/**
 * The kept photo's bytes, or null for anything that isn't exactly what we write: another shape or version, not an
 * ArrayBuffer, empty, over the hard cap, or not a whole JPEG. Null reads as "no photo" (the choice falls back to None).
 */
export function parseStoredCustomBackground(value: unknown): ArrayBuffer | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<StoredCustomBackground>;
  if (record.v !== CUSTOM_BACKGROUND_RECORD_VERSION) return null;
  const jpeg = record.jpeg;
  if (!(jpeg instanceof ArrayBuffer)) return null;
  if (jpeg.byteLength === 0 || jpeg.byteLength > CUSTOM_BACKGROUND_HARD_CAP_BYTES) return null;
  if (!isJpeg(new Uint8Array(jpeg))) return null;
  return jpeg;
}
