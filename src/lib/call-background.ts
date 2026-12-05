import type { DailyInputSettings, DailyInputVideoProcessorSettings } from "@daily-co/daily-js";

/**
 * Video backgrounds in a call (2026-12-04): None, a light or strong blur, or one of our own backgrounds, applied by
 * Daily's video processor to this person's OWN outgoing camera (`updateInputSettings`, never a remote track).
 * Pure and client-safe; the browser halves are call-background-image.ts (paints a preset), use-call-background.ts
 * (storage, Daily events) and components/call-background-control.tsx (the picker). "Your photo" (a picture the person
 * picks from their own computer, 2026-12-05) has its rules in call-background-custom.ts (checks, crop, quality) and its
 * browser halves in call-background-custom-image.ts (decode + re-encode) and call-background-custom-store.ts
 * (IndexedDB): it is never uploaded, only handed to Daily's processor like our own drawn backgrounds.
 *
 * Where it runs, and why only the Collab session has it today (read before wiring another surface):
 * - Daily 0.91's video processor is Banuba's SDK, a WebAssembly module (BanubaSDK.wasm, downloaded from Daily's own
 *   c.daily.co with a token from Daily's API) that runs in the browser on WebGL.
 * - In Daily Prebuilt (`createFrame`, renderer "prebuilt": Collab sessions) it runs inside Daily's cross-origin
 *   iframe, under Daily's CSP, so our CSP (no 'wasm-unsafe-eval') doesn't apply and nothing in src/proxy.ts changes.
 * - In call-object mode (`createCallObject`: 1:1 calls "direct", live streams "custom") it runs in OUR page, where
 *   the CSP blocks WebAssembly compilation. Those surfaces get "needs_csp" until the owner approves the CSP change
 *   described in CLAUDE.md ("Call backgrounds") and flips PAGE_WASM_ALLOWED.
 * - daily-js reports no support on any mobile browser or WebView (its `supportedBrowser().supportsVideoProcessing` is
 *   false for every user agent with "Mobi"/"Android" or an iPad), so the native apps and phones never see the picker.
 */

/** Our CSP lets WebAssembly compile in our own page. False: see the header; change only with the CSP change. */
export const PAGE_WASM_ALLOWED = false;

/** Our own backgrounds: drawn on the device from these colours (call-background-image.ts), no image file at all. */
export type CallBackgroundPaint =
  | { kind: "solid"; color: string }
  | { kind: "linear"; angle: number; stops: readonly string[] }
  | { kind: "radial"; stops: readonly string[] };

export const CALL_BACKGROUND_PRESETS = [
  { key: "studio", paint: { kind: "radial", stops: ["#e4e7eb", "#8a929c"] } },
  { key: "dawn", paint: { kind: "linear", angle: 135, stops: ["#f7d9c4", "#c8b6e2"] } },
  { key: "ocean", paint: { kind: "linear", angle: 160, stops: ["#2a7f9e", "#0b2545"] } },
  { key: "forest", paint: { kind: "linear", angle: 180, stops: ["#40916c", "#1b4332"] } },
  { key: "sunset", paint: { kind: "linear", angle: 135, stops: ["#f4a261", "#c8553d", "#6d2e46"] } },
  { key: "night", paint: { kind: "radial", stops: ["#3a3d5c", "#0d0e1a"] } },
  { key: "sand", paint: { kind: "solid", color: "#e9dcc3" } },
  { key: "slate", paint: { kind: "solid", color: "#3b4351" } },
] as const satisfies readonly { key: string; paint: CallBackgroundPaint }[];

export type CallBackgroundPresetKey = (typeof CALL_BACKGROUND_PRESETS)[number]["key"];
export type CallBackgroundImageId = `image-${CallBackgroundPresetKey}`;
/** "custom": the person's own photo from this device (one per user per device, see call-background-custom.ts). */
export type CallBackgroundId = "none" | "blur-light" | "blur-strong" | "custom" | CallBackgroundImageId;

export const CALL_BACKGROUND_BLUR_STRENGTH = { "blur-light": 0.5, "blur-strong": 1 } as const;

/**
 * Every option in picker order: None, the two blurs, the person's own photo, then the presets. "custom" is listed
 * only while a photo is kept on this device (callBackgroundOptions); this full list is what can be stored.
 */
export const CALL_BACKGROUND_IDS: readonly CallBackgroundId[] = [
  "none",
  "blur-light",
  "blur-strong",
  "custom",
  ...CALL_BACKGROUND_PRESETS.map((p) => `image-${p.key}` as CallBackgroundImageId),
];

/** The options the picker shows: "Your photo" only when one is kept on this device. */
export function callBackgroundOptions(hasCustomImage: boolean): readonly CallBackgroundId[] {
  return hasCustomImage ? CALL_BACKGROUND_IDS : CALL_BACKGROUND_IDS.filter((id) => id !== "custom");
}

/** A background picture is needed (our drawn ones or the person's photo); blur and None need none. */
export function needsBackgroundImage(id: CallBackgroundId): boolean {
  return id === "custom" || id.startsWith("image-");
}

export function isCallBackgroundId(value: unknown): value is CallBackgroundId {
  return typeof value === "string" && (CALL_BACKGROUND_IDS as readonly string[]).includes(value);
}

export function presetForId(id: CallBackgroundId) {
  if (!id.startsWith("image-")) return null;
  const key = id.slice("image-".length);
  return CALL_BACKGROUND_PRESETS.find((p) => p.key === key) ?? null;
}

// ---- Persistence (per user, per device) ----

export const CALL_BACKGROUND_STORAGE_PREFIX = "yukon3t:callBackground:";

export function callBackgroundStorageKey(userId: string) {
  return `${CALL_BACKGROUND_STORAGE_PREFIX}${userId}`;
}

/**
 * Anything that isn't exactly one of today's ids (corrupt, an older id, a removed preset) reads as "none". "custom"
 * is only the choice; the photo itself is in IndexedDB under the same key, and a missing one also means "none".
 */
export function parseStoredCallBackground(raw: unknown): CallBackgroundId {
  return isCallBackgroundId(raw) ? raw : "none";
}

export function readStoredCallBackground(storage: Pick<Storage, "getItem"> | null, userId: string | null): CallBackgroundId {
  if (!storage || !userId) return "none";
  try {
    return parseStoredCallBackground(storage.getItem(callBackgroundStorageKey(userId)));
  } catch {
    return "none";
  }
}

/** False when the device wouldn't keep it (private mode, blocked storage, quota); the choice still applies now. */
export function writeStoredCallBackground(
  storage: Pick<Storage, "setItem" | "removeItem"> | null,
  userId: string | null,
  id: CallBackgroundId,
): boolean {
  if (!storage || !userId) return false;
  try {
    if (id === "none") storage.removeItem(callBackgroundStorageKey(userId));
    else storage.setItem(callBackgroundStorageKey(userId), id);
    return true;
  } catch {
    return false;
  }
}

/** Whether this device has the person's photo: not read yet, none, or kept. */
export type CustomBackgroundState = "unknown" | "absent" | "present";

/**
 * The choice in effect: "Your photo" without a photo kept on this device (deleted, corrupt, never saved, cleared by
 * the browser) is None. While the photo is still being read it stays "custom" (the picker and join wait for it).
 */
export function effectiveCallBackground(stored: CallBackgroundId, custom: CustomBackgroundState): CallBackgroundId {
  return stored === "custom" && custom === "absent" ? "none" : stored;
}

// ---- Feature detection ----

/** The Daily front end a session uses (CallSession.renderer): only Prebuilt runs the processor outside our CSP. */
export type CallRenderer = "prebuilt" | "custom" | "direct";

export type CallBackgroundSupport =
  | "supported"
  /** Call-object surface: the processor would compile WebAssembly in our page, which our CSP blocks. */
  | "needs_csp"
  /** The Capacitor app's WebView: daily-js reports no support there, and it has never been tested. */
  | "native_app"
  /** daily-js says this browser can't (any phone or tablet browser, no WebGL, too old), or it couldn't be asked. */
  | "unsupported_browser";

export function callBackgroundSupport({
  renderer,
  isNativeApp,
  dailySupportsVideoProcessing,
  pageWasmAllowed = PAGE_WASM_ALLOWED,
}: {
  renderer: CallRenderer;
  isNativeApp: boolean;
  /** `DailyIframe.supportedBrowser().supportsVideoProcessing`; null when it couldn't be read. */
  dailySupportsVideoProcessing: boolean | null;
  pageWasmAllowed?: boolean;
}): CallBackgroundSupport {
  if (renderer !== "prebuilt" && !pageWasmAllowed) return "needs_csp";
  if (isNativeApp) return "native_app";
  if (dailySupportsVideoProcessing !== true) return "unsupported_browser";
  return "supported";
}

/** An older or weaker computer: the picker says effects may slow it down (it is never hidden for this alone). */
export function isLowPowerDevice({
  hardwareConcurrency,
  deviceMemory,
}: {
  hardwareConcurrency?: number | null;
  deviceMemory?: number | null;
}): boolean {
  if (typeof hardwareConcurrency === "number" && hardwareConcurrency > 0 && hardwareConcurrency <= 2) return true;
  if (typeof deviceMemory === "number" && deviceMemory > 0 && deviceMemory <= 2) return true;
  return false;
}

// ---- Daily settings ----

/**
 * What to hand `updateInputSettings` / `join({ inputSettings })` for a choice. Only `video.processor` is ever set:
 * the camera's own constraints stay Daily's. A background needs its picture's bytes (`image`, a JPEG drawn on the
 * device); without them there is nothing to send, so null (the caller treats that as a failure and falls back).
 */
export function callBackgroundInputSettings(id: CallBackgroundId, image: ArrayBuffer | null = null): DailyInputSettings | null {
  const processor = callBackgroundProcessor(id, image);
  return processor ? { video: { processor } } : null;
}

function callBackgroundProcessor(id: CallBackgroundId, image: ArrayBuffer | null): DailyInputVideoProcessorSettings | null {
  if (id === "none") return { type: "none" };
  if (id === "blur-light" || id === "blur-strong") {
    return { type: "background-blur", config: { strength: CALL_BACKGROUND_BLUR_STRENGTH[id] } };
  }
  if (!needsBackgroundImage(id) || (id !== "custom" && !presetForId(id)) || !image || image.byteLength === 0) return null;
  return { type: "background-image", config: { source: image } };
}

/** Whether Daily's current settings already are this choice (a background picture can only be matched by type). */
export function processorMatches(settings: DailyInputSettings | null | undefined, id: CallBackgroundId): boolean {
  const processor = settings?.video?.processor;
  const type = processor?.type ?? "none";
  if (id === "none") return type === "none";
  if (id === "blur-light" || id === "blur-strong") {
    if (processor?.type !== "background-blur") return false;
    const strength = processor.config?.strength ?? 1;
    return Math.abs(strength - CALL_BACKGROUND_BLUR_STRENGTH[id]) < 0.01;
  }
  return type === "background-image";
}

/**
 * The option matching what Daily reports, for a change made in the call provider's own menu: null when it isn't one
 * of ours (a picture set there, face detection), which leaves the picker as it was.
 */
export function idFromProcessor(
  processor: DailyInputVideoProcessorSettings | null | undefined,
  current: CallBackgroundId,
): CallBackgroundId | null {
  const type = processor?.type ?? "none";
  if (type === "none") return "none";
  if (processor?.type === "background-blur") {
    const strength = processor.config?.strength ?? 1;
    return strength <= 0.75 ? "blur-light" : "blur-strong";
  }
  if (type === "background-image" && needsBackgroundImage(current)) return current;
  return null;
}

/** Which Daily `nonfatal-error` types mean the background didn't take (Daily then clears the processor itself). */
export function callBackgroundFailure(type: unknown): "input" | "processor" | null {
  if (type === "input-settings-error") return "input";
  if (type === "video-processor-error") return "processor";
  return null;
}

// ---- Drawing ----

/** CSS for a picker swatch; the same colours call-background-image.ts paints, so the swatch is the background. */
export function callBackgroundCss(paint: CallBackgroundPaint): string {
  if (paint.kind === "solid") return paint.color;
  const stops = paint.stops.join(", ");
  if (paint.kind === "linear") return `linear-gradient(${paint.angle}deg, ${stops})`;
  return `radial-gradient(circle farthest-corner at 50% 50%, ${stops})`;
}

/**
 * The start and end of a CSS `linear-gradient(<angle>deg)` line on a w x h box (0deg points up, clockwise), for a
 * canvas gradient that looks like the swatch: through the centre, long enough that the corners get the end colours.
 */
export function linearGradientLine(angleDeg: number, w: number, h: number) {
  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
  const cx = w / 2;
  const cy = h / 2;
  return { x0: cx - dx * half, y0: cy - dy * half, x1: cx + dx * half, y1: cy + dy * half };
}

/** Evenly spaced stop offsets (0..1) for n colours. */
export function stopOffsets(count: number): number[] {
  if (count <= 1) return [0];
  return Array.from({ length: count }, (_, i) => i / (count - 1));
}

// ---- Picker keyboard ----

/** Which option an arrow / Home / End key moves to (wraps round); right-to-left swaps left and right. */
export function nextCallBackgroundOption(
  current: CallBackgroundId,
  key: string,
  rtl: boolean,
  options: readonly CallBackgroundId[] = CALL_BACKGROUND_IDS,
): CallBackgroundId | undefined {
  const index = Math.max(0, options.indexOf(current));
  const last = options.length - 1;
  const forward = rtl ? "ArrowLeft" : "ArrowRight";
  const backward = rtl ? "ArrowRight" : "ArrowLeft";
  if (key === forward || key === "ArrowDown") return options[index === last ? 0 : index + 1];
  if (key === backward || key === "ArrowUp") return options[index === 0 ? last : index - 1];
  if (key === "Home") return options[0];
  if (key === "End") return options[last];
  return undefined;
}
