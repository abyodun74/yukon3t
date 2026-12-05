import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CUSTOM_BACKGROUND_ACCEPT,
  CUSTOM_BACKGROUND_HARD_CAP_BYTES,
  CUSTOM_BACKGROUND_HEIGHT,
  CUSTOM_BACKGROUND_MAX_INPUT_BYTES,
  CUSTOM_BACKGROUND_MAX_PIXELS,
  CUSTOM_BACKGROUND_MAX_SIDE,
  CUSTOM_BACKGROUND_QUALITIES,
  CUSTOM_BACKGROUND_TARGET_BYTES,
  CUSTOM_BACKGROUND_WIDTH,
  checkDimensions,
  checkInputSize,
  coverCrop,
  customBackgroundRecord,
  encodeWithinBudget,
  inspectImageBytes,
  isJpeg,
  parseStoredCustomBackground,
  sniffImageFormat,
} from "@/lib/call-background-custom";
import {
  clearCallBackgroundFromDevice,
  deleteCustomBackground,
  loadCustomBackground,
  saveCustomBackground,
  type CustomBackgroundKv,
} from "@/lib/call-background-custom-store";
import { processCustomBackgroundFile } from "@/lib/call-background-custom-image";

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");

// ---- Byte fixtures: just enough of each format's header ----

const bytes = (...parts: (number[] | Uint8Array | string)[]) => {
  const out: number[] = [];
  for (const p of parts) {
    if (typeof p === "string") for (const c of p) out.push(c.charCodeAt(0));
    else out.push(...p);
  }
  return Uint8Array.from(out);
};
const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const le24 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];
const le32 = (n: number) => [...le24(n), (n >>> 24) & 0xff];

function jpeg(width: number, height: number, { exifBytes = 0 } = {}) {
  const app1 = exifBytes > 0 ? [0xff, 0xe1, ...be16(exifBytes + 2), ...new Array(exifBytes).fill(0x45)] : [];
  const sof = [0xff, 0xc0, ...be16(17), 8, ...be16(height), ...be16(width), 3, ...new Array(9).fill(0)];
  return bytes([0xff, 0xd8], [0xff, 0xe0, ...be16(16), ...new Array(14).fill(0)], app1, sof, [0xff, 0xda, 0, 2], [0xff, 0xd9]);
}

function pngChunk(type: string, data: number[]) {
  return bytes(be32(data.length), type, data, [0, 0, 0, 0]);
}
function png(width: number, height: number, { animated = false } = {}) {
  return bytes(
    [0x89], "PNG", [0x0d, 0x0a, 0x1a, 0x0a],
    pngChunk("IHDR", [...be32(width), ...be32(height), 8, 6, 0, 0, 0]),
    animated ? pngChunk("acTL", [...be32(2), ...be32(0)]) : [],
    pngChunk("IDAT", [1, 2, 3]),
    pngChunk("IEND", []),
  );
}

function riff(chunks: Uint8Array[]) {
  const body = bytes("WEBP", ...chunks);
  return bytes("RIFF", le32(body.length), body);
}
const webpChunk = (type: string, data: number[]) => bytes(type, le32(data.length), data, data.length % 2 ? [0] : []);
const vp8 = (w: number, h: number) => webpChunk("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(w), ...le16(h), 0, 0]);
const vp8l = (w: number, h: number) => {
  const bits = (w - 1) | ((h - 1) << 14);
  return webpChunk("VP8L", [0x2f, ...le32(bits >>> 0), 0, 0]);
};
const vp8x = (w: number, h: number, flags = 0) => webpChunk("VP8X", [flags, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);

function box(type: string, payload: Uint8Array | number[]) {
  const p = payload instanceof Uint8Array ? payload : Uint8Array.from(payload);
  return bytes(be32(p.length + 8), type, p);
}
function heic(width: number, height: number, { brand = "heic", ispeInMeta = true } = {}) {
  const ispe = box("ispe", [0, 0, 0, 0, ...be32(width), ...be32(height)]);
  const meta = box("meta", ispeInMeta ? bytes([0, 0, 0, 0], box("iprp", box("ipco", ispe))) : [0, 0, 0, 0]);
  const mdat = box("mdat", ispeInMeta ? [1, 2, 3, 4] : bytes([9, 9], ispe));
  return bytes(box("ftyp", bytes(brand, [0, 0, 0, 0], "mif1", brand)), meta, mdat);
}

describe("type by the file's bytes, never its name", () => {
  it("recognises JPEG, PNG, WebP and HEIC", () => {
    expect(sniffImageFormat(jpeg(10, 10))).toBe("jpeg");
    expect(sniffImageFormat(png(10, 10))).toBe("png");
    expect(sniffImageFormat(riff([vp8(10, 10)]))).toBe("webp");
    expect(sniffImageFormat(heic(10, 10))).toBe("heic");
    expect(sniffImageFormat(heic(10, 10, { brand: "mif1" }))).toBe("heic");
  });

  it("refuses SVG, GIF, BMP, AVIF-only, text and empty input", () => {
    const refused = [
      bytes('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      bytes("<svg width='10' height='10'></svg>"),
      bytes("GIF89a", [10, 0, 10, 0, 0, 0, 0]),
      bytes("BM", new Array(40).fill(0)),
      bytes(box("ftyp", bytes("avif", [0, 0, 0, 0], "avif"))),
      bytes("%PDF-1.7 not an image"),
      bytes("hello.jpg"),
      new Uint8Array(0),
    ];
    for (const b of refused) {
      expect(sniffImageFormat(b)).toBeNull();
      expect(inspectImageBytes(b).ok).toBe(false);
    }
    expect(inspectImageBytes(bytes("<svg></svg>"))).toEqual({ ok: false, reason: "unsupported" });
    expect(inspectImageBytes(bytes("GIF89a", [10, 0, 10, 0]))).toEqual({ ok: false, reason: "unsupported" });
    expect(inspectImageBytes(new Uint8Array(0))).toEqual({ ok: false, reason: "unreadable" });
  });

  it("the accept list keeps the literal image/* (Capacitor quirk) and names the formats", () => {
    expect(CUSTOM_BACKGROUND_ACCEPT.split(",")).toContain("image/*");
    for (const t of ["image/jpeg", "image/png", "image/webp", "image/heic", ".heic"]) expect(CUSTOM_BACKGROUND_ACCEPT).toContain(t);
    expect(CUSTOM_BACKGROUND_ACCEPT).not.toMatch(/svg|gif/i);
  });
});

describe("pixel size from the header, before decoding", () => {
  it("reads every format's size", () => {
    expect(inspectImageBytes(jpeg(4032, 3024))).toEqual({ ok: true, format: "jpeg", width: 4032, height: 3024 });
    expect(inspectImageBytes(jpeg(1920, 1080, { exifBytes: 30_000 }))).toEqual({ ok: true, format: "jpeg", width: 1920, height: 1080 });
    expect(inspectImageBytes(png(800, 600))).toEqual({ ok: true, format: "png", width: 800, height: 600 });
    expect(inspectImageBytes(riff([vp8(640, 480)]))).toEqual({ ok: true, format: "webp", width: 640, height: 480 });
    expect(inspectImageBytes(riff([vp8l(300, 200)]))).toEqual({ ok: true, format: "webp", width: 300, height: 200 });
    expect(inspectImageBytes(riff([vp8x(2000, 1000), vp8(2000, 1000)]))).toEqual({ ok: true, format: "webp", width: 2000, height: 1000 });
    expect(inspectImageBytes(heic(4032, 3024))).toEqual({ ok: true, format: "heic", width: 4032, height: 3024 });
  });

  it("refuses a decompression bomb: a tiny file claiming a huge picture", () => {
    const bomb = png(100_000, 100_000);
    expect(bomb.length).toBeLessThan(200);
    expect(inspectImageBytes(bomb)).toEqual({ ok: false, reason: "dimensions" });
    expect(inspectImageBytes(jpeg(65_000, 65_000))).toEqual({ ok: false, reason: "dimensions" });
    expect(inspectImageBytes(riff([vp8x(16_000, 16_000)]))).toEqual({ ok: false, reason: "dimensions" });
    expect(inspectImageBytes(heic(20_000, 20_000))).toEqual({ ok: false, reason: "dimensions" });
    // Under the per-side limit but over the pixel budget.
    expect(inspectImageBytes(png(9000, 9000))).toEqual({ ok: false, reason: "dimensions" });
  });

  it("limits", () => {
    expect(checkDimensions(CUSTOM_BACKGROUND_MAX_SIDE, 4000)).toBeNull();
    expect(checkDimensions(CUSTOM_BACKGROUND_MAX_SIDE + 1, 100)).toBe("dimensions");
    expect(checkDimensions(8064, 6048)).toBeNull(); // a 48 MP phone photo
    expect(CUSTOM_BACKGROUND_MAX_PIXELS).toBeGreaterThanOrEqual(8064 * 6048);
    expect(checkDimensions(10, 10)).toBe("dimensions");
    expect(checkDimensions(0, 10)).toBe("unreadable");
    expect(checkDimensions(Number.NaN, 10)).toBe("unreadable");
  });

  it("refuses moving pictures", () => {
    expect(inspectImageBytes(png(100, 100, { animated: true }))).toEqual({ ok: false, reason: "animated" });
    expect(inspectImageBytes(riff([vp8x(100, 100, 0x02)]))).toEqual({ ok: false, reason: "animated" });
    expect(inspectImageBytes(riff([vp8x(100, 100), webpChunk("ANIM", [0, 0, 0, 0, 0, 0])]))).toEqual({ ok: false, reason: "animated" });
    expect(inspectImageBytes(heic(100, 100, { brand: "msf1" }))).toEqual({ ok: false, reason: "animated" });
    expect(inspectImageBytes(heic(100, 100, { brand: "hevc" }))).toEqual({ ok: false, reason: "animated" });
  });

  it("an unreadable or cut-short header is refused, never guessed", () => {
    expect(inspectImageBytes(jpeg(100, 100).slice(0, 12))).toEqual({ ok: false, reason: "unreadable" });
    expect(inspectImageBytes(bytes([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9]))).toEqual({ ok: false, reason: "unreadable" });
    expect(inspectImageBytes(png(100, 100).slice(0, 14))).toEqual({ ok: false, reason: "unreadable" });
    expect(inspectImageBytes(riff([webpChunk("VP8 ", [0, 0, 0, 1, 2, 3, 0, 0, 0, 0])]))).toEqual({ ok: false, reason: "unreadable" });
    // An 'ispe' only inside the picture data doesn't count.
    expect(inspectImageBytes(heic(100, 100, { ispeInMeta: false }))).toEqual({ ok: false, reason: "unreadable" });
  });

  it("input size: at most 15 MB, never empty", () => {
    expect(CUSTOM_BACKGROUND_MAX_INPUT_BYTES).toBe(15 * 1024 * 1024);
    expect(checkInputSize(CUSTOM_BACKGROUND_MAX_INPUT_BYTES)).toBeNull();
    expect(checkInputSize(CUSTOM_BACKGROUND_MAX_INPUT_BYTES + 1)).toBe("too_large");
    expect(checkInputSize(0)).toBe("unreadable");
    expect(checkInputSize(Number.NaN)).toBe("unreadable");
  });
});

describe("cover crop to 1280x720", () => {
  const ratio = (c: { sw: number; sh: number }) => c.sw / c.sh;
  const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-9);

  it("keeps the aspect (never stretches) and centres the crop", () => {
    for (const [w, h] of [
      [4032, 3024],
      [3024, 4032],
      [1280, 720],
      [5000, 1000],
      [640, 480],
      [300, 300],
      [12000, 64],
    ]) {
      const c = coverCrop(w, h);
      close(ratio(c), CUSTOM_BACKGROUND_WIDTH / CUSTOM_BACKGROUND_HEIGHT);
      expect(c.sw).toBeLessThanOrEqual(w + 1e-9);
      expect(c.sh).toBeLessThanOrEqual(h + 1e-9);
      close(c.sx * 2 + c.sw, w);
      close(c.sy * 2 + c.sh, h);
      // One side is used in full: the picture fills the frame with as little cut as possible.
      expect(Math.abs(c.sw - w) < 1e-9 || Math.abs(c.sh - h) < 1e-9).toBe(true);
    }
  });

  it("examples", () => {
    expect(coverCrop(1280, 720)).toEqual({ sx: 0, sy: 0, sw: 1280, sh: 720 });
    expect(coverCrop(1600, 1200)).toEqual({ sx: 0, sy: 150, sw: 1600, sh: 900 }); // 4:3 loses top and bottom
    expect(coverCrop(1080, 1920)).toEqual({ sx: 0, sy: 656.25, sw: 1080, sh: 607.5 }); // portrait: a centre band
    expect(coverCrop(3200, 900)).toEqual({ sx: 800, sy: 0, sw: 1600, sh: 900 }); // panorama loses the sides
  });
});

describe("quality stepping", () => {
  const jpegOf = (size: number) => {
    const b = new Uint8Array(size);
    b.set([0xff, 0xd8, 0xff]);
    b.set([0xff, 0xd9], size - 2);
    return b.buffer;
  };

  it("starts at 0.85 and stops at the first result under the target", () => {
    expect(CUSTOM_BACKGROUND_QUALITIES[0]).toBe(0.85);
    const asked: number[] = [];
    const sizes: Record<number, number> = { 0.85: 520_000, 0.78: 410_000, 0.7: 290_000, 0.62: 200_000 };
    const result = encodeWithinBudget((q) => {
      asked.push(q);
      return jpegOf(sizes[q] ?? 100_000);
    });
    expect(asked).toEqual([0.85, 0.78, 0.7]);
    expect(result?.quality).toBe(0.7);
    expect(result?.bytes.byteLength).toBe(290_000);
  });

  it("a small picture keeps 0.85", () => {
    expect(encodeWithinBudget(() => jpegOf(120_000))?.quality).toBe(0.85);
  });

  it("nothing under the target: the smallest under the hard cap; nothing under the cap: null", () => {
    const sizes = [900_000, 700_000, 460_000, 440_000, 430_000, 420_000];
    const result = encodeWithinBudget((q) => jpegOf(sizes[CUSTOM_BACKGROUND_QUALITIES.indexOf(q as never)]));
    expect(result?.bytes.byteLength).toBe(420_000);
    expect(result?.bytes.byteLength).toBeLessThanOrEqual(CUSTOM_BACKGROUND_HARD_CAP_BYTES);
    expect(encodeWithinBudget(() => jpegOf(CUSTOM_BACKGROUND_HARD_CAP_BYTES + 1))).toBeNull();
    expect(CUSTOM_BACKGROUND_TARGET_BYTES).toBe(300 * 1024);
  });

  it("an encoder that gives nothing, throws, or returns a non-JPEG (a PNG fallback) never counts", () => {
    expect(encodeWithinBudget(() => null)).toBeNull();
    expect(
      encodeWithinBudget(() => {
        throw new Error("canvas tainted");
      }),
    ).toBeNull();
    expect(encodeWithinBudget(() => png(10, 10).buffer as ArrayBuffer)).toBeNull();
    expect(encodeWithinBudget(() => new ArrayBuffer(0))).toBeNull();
  });
});

describe("what is kept on the device", () => {
  const good = jpeg(1280, 720).buffer as ArrayBuffer;

  it("only our own record shape with a whole JPEG under the cap reads back", () => {
    expect(isJpeg(new Uint8Array(good))).toBe(true);
    expect(parseStoredCustomBackground(customBackgroundRecord(good, 1))).toBe(good);
    const big = new Uint8Array(CUSTOM_BACKGROUND_HARD_CAP_BYTES + 10);
    big.set([0xff, 0xd8, 0xff]);
    big.set([0xff, 0xd9], big.length - 2);
    for (const value of [
      null,
      undefined,
      "",
      "data:image/jpeg;base64,/9j/",
      42,
      [],
      {},
      { v: 2, jpeg: good, savedAt: 1 },
      { v: 1, jpeg: "not bytes", savedAt: 1 },
      { v: 1, jpeg: new Uint8Array(good), savedAt: 1 },
      { v: 1, jpeg: new ArrayBuffer(0), savedAt: 1 },
      { v: 1, jpeg: png(10, 10).buffer, savedAt: 1 },
      { v: 1, jpeg: good.slice(0, 10), savedAt: 1 },
      { v: 1, jpeg: big.buffer, savedAt: 1 },
    ]) {
      expect(parseStoredCustomBackground(value)).toBeNull();
    }
  });
});

function fakeKv(initial: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(initial));
  const kv: CustomBackgroundKv = {
    get: async (k) => data.get(k),
    put: async (k, v) => void data.set(k, v),
    delete: async (k) => void data.delete(k),
  };
  return { data, kv };
}

const failingKv: CustomBackgroundKv = {
  get: () => Promise.reject(new Error("InvalidStateError")),
  put: () => Promise.reject(new Error("QuotaExceededError")),
  delete: () => Promise.reject(new Error("InvalidStateError")),
};

describe("IndexedDB persistence (one photo per user per device)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const photo = jpeg(1280, 720).buffer as ArrayBuffer;
  const KEY = "yukon3t:callBackground:u1";

  it("writes the processed JPEG under the namespaced key and reads it back; a new one replaces it", async () => {
    const { data, kv } = fakeKv();
    expect(await saveCustomBackground("u1", photo, kv, 5)).toBe(true);
    expect([...data.keys()]).toEqual([KEY]);
    expect(data.get(KEY)).toMatchObject({ v: 1, savedAt: 5 });
    expect(new Uint8Array((await loadCustomBackground("u1", kv))!)).toEqual(new Uint8Array(photo));
    const second = jpeg(640, 360).buffer as ArrayBuffer;
    await saveCustomBackground("u1", second, kv, 6);
    expect(data.size).toBe(1);
    expect((await loadCustomBackground("u1", kv))!.byteLength).toBe(second.byteLength);
    expect(await loadCustomBackground("u2", kv)).toBeNull();
  });

  it("never stores something that wouldn't read back", async () => {
    const { data, kv } = fakeKv();
    expect(await saveCustomBackground("u1", new ArrayBuffer(0), kv)).toBe(false);
    expect(await saveCustomBackground("u1", png(10, 10).buffer as ArrayBuffer, kv)).toBe(false);
    expect(await saveCustomBackground(null, photo, kv)).toBe(false);
    expect(data.size).toBe(0);
  });

  it("corrupt, oversized or foreign values read as no photo and are deleted", async () => {
    for (const bad of ["x", { v: 1, jpeg: "x" }, { v: 1, jpeg: new ArrayBuffer(CUSTOM_BACKGROUND_HARD_CAP_BYTES + 1) }, 7]) {
      const { data, kv } = fakeKv({ [KEY]: bad });
      expect(await loadCustomBackground("u1", kv)).toBeNull();
      expect(data.has(KEY)).toBe(false);
    }
  });

  it("blocked storage, no IndexedDB or a stuck database never throws and never hangs", async () => {
    expect(await loadCustomBackground("u1", failingKv)).toBeNull();
    expect(await saveCustomBackground("u1", photo, failingKv)).toBe(false);
    expect(await deleteCustomBackground("u1", failingKv)).toBe(false);
    expect(await loadCustomBackground("u1", null)).toBeNull();
    expect(await loadCustomBackground(null, fakeKv().kv)).toBeNull();
    vi.useFakeTimers();
    const stuck: CustomBackgroundKv = { get: () => new Promise(() => {}), put: () => new Promise(() => {}), delete: () => new Promise(() => {}) };
    const load = loadCustomBackground("u1", stuck);
    const clear = clearCallBackgroundFromDevice("u1", { storage: null, kv: stuck });
    await vi.advanceTimersByTimeAsync(3_100);
    expect(await load).toBeNull();
    await expect(clear).resolves.toBeUndefined();
  });

  it("Remove and sign-out delete it; sign-out also drops the stored choice", async () => {
    const { data, kv } = fakeKv({ [KEY]: customBackgroundRecord(photo, 1), "yukon3t:callBackground:u2": customBackgroundRecord(photo, 1) });
    expect(await deleteCustomBackground("u1", kv)).toBe(true);
    expect(data.has(KEY)).toBe(false);
    data.set(KEY, customBackgroundRecord(photo, 1));
    const local = new Map([
      [KEY, "custom"],
      ["yukon3t:callBackground:u2", "blur-light"],
    ]);
    await clearCallBackgroundFromDevice("u1", { storage: { removeItem: (k) => void local.delete(k) }, kv });
    expect(data.has(KEY)).toBe(false);
    expect(local.has(KEY)).toBe(false);
    // Another account's on this device is left alone.
    expect(data.has("yukon3t:callBackground:u2")).toBe(true);
    expect(local.get("yukon3t:callBackground:u2")).toBe("blur-light");
    const throwing = {
      removeItem: () => {
        throw new Error("SecurityError");
      },
    };
    await expect(clearCallBackgroundFromDevice("u1", { storage: throwing, kv: failingKv })).resolves.toBeUndefined();
    await expect(clearCallBackgroundFromDevice(null)).resolves.toBeUndefined();
  });
});

describe("processing refuses before decoding anything", () => {
  it("too big, SVG, GIF, animated, bomb: refused from the bytes (no createImageBitmap in this test runtime)", async () => {
    expect(await processCustomBackgroundFile(new Blob([new Uint8Array(CUSTOM_BACKGROUND_MAX_INPUT_BYTES + 1)]))).toEqual({
      ok: false,
      reason: "too_large",
    });
    expect(await processCustomBackgroundFile(new Blob([new Uint8Array(0)]))).toEqual({ ok: false, reason: "unreadable" });
    const svg = new Blob(["<svg xmlns='http://www.w3.org/2000/svg'/>"], { type: "image/jpeg" }); // lies about its type
    expect(await processCustomBackgroundFile(svg)).toEqual({ ok: false, reason: "unsupported" });
    expect(await processCustomBackgroundFile(new Blob([bytes("GIF89a", [1, 0, 1, 0])], { type: "image/png" }))).toEqual({
      ok: false,
      reason: "unsupported",
    });
    expect(await processCustomBackgroundFile(new Blob([png(100, 100, { animated: true })]))).toEqual({ ok: false, reason: "animated" });
    expect(await processCustomBackgroundFile(new Blob([png(100_000, 100_000)]))).toEqual({ ok: false, reason: "dimensions" });
    // A real header but no browser decoder here: "unreadable", the same answer a browser gives for HEIC it can't open.
    expect(await processCustomBackgroundFile(new Blob([png(800, 600)]))).toEqual({ ok: false, reason: "unreadable" });
  });
});

describe("source guards: the picked photo never leaves the device", () => {
  const FILES = [
    "src/lib/call-background-custom.ts",
    "src/lib/call-background-custom-image.ts",
    "src/lib/call-background-custom-store.ts",
    "src/lib/use-call-background.ts",
    "src/components/call-background-control.tsx",
  ];

  it("no network API, upload helper or remote URL in any file that touches it", () => {
    for (const file of FILES) {
      const source = read(file);
      expect(source, file).not.toMatch(/\bfetch\s*\(/);
      expect(source, file).not.toMatch(/XMLHttpRequest|FormData|sendBeacon|WebSocket|EventSource/);
      expect(source, file).not.toMatch(/upload-client|presign|createUploadUrl|requestUploadUrls|\/api\//);
      expect(source, file).not.toMatch(/https?:\/\//);
      expect(source, file).not.toMatch(/from "@\/app\/actions/);
      expect(source, file).not.toMatch(/createObjectURL/);
    }
  });

  it("the photo goes to Daily only as bytes (config.source ArrayBuffer), never as a URL", () => {
    const hook = read("src/lib/use-call-background.ts");
    expect(hook).toContain("callBackgroundInputSettings(id, backgroundImageFor(userId, id))");
    expect(hook).toMatch(/image \? image\.slice\(0\) : null/);
    const image = read("src/lib/call-background-custom-image.ts");
    expect(image).toContain('imageOrientation: "from-image"');
    expect(image).toContain('toDataURL("image/jpeg", quality)');
  });

  it("the picker's file input keeps image/* and goes through openFilePicker", () => {
    const control = read("src/components/call-background-control.tsx");
    expect(control).toContain("accept={CUSTOM_BACKGROUND_ACCEPT}");
    expect(control).toContain("openFilePicker(fileInputRef.current)");
    expect(control).toMatch(/markNativePickerInactive\(\);\s*void pickPhoto\(e\.target\.files\?\.\[0\]\);\s*e\.target\.value = "";/);
  });

  it("sign-out clears this user's background choice and photo", () => {
    const signOut = read("src/lib/sign-out-client.ts");
    expect(signOut).toContain('import { forgetCallBackgroundForUser } from "@/lib/use-call-background";');
    expect(signOut).toMatch(/if \(userId\) await forgetCallBackgroundForUser\(userId\);/);
    // Before the server sign-out, so it happens while the page still knows the user.
    expect(signOut.indexOf("forgetCallBackgroundForUser(userId)")).toBeLessThan(signOut.indexOf("await signOutAction()"));
    const hook = read("src/lib/use-call-background.ts");
    expect(hook).toMatch(/export async function forgetCallBackgroundForUser[\s\S]*?clearCallBackgroundFromDevice\(userId\)/);
  });
});
