import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CALL_BACKGROUND_BLUR_STRENGTH,
  CALL_BACKGROUND_IDS,
  CALL_BACKGROUND_PRESETS,
  PAGE_WASM_ALLOWED,
  callBackgroundCss,
  callBackgroundFailure,
  callBackgroundInputSettings,
  callBackgroundOptions,
  callBackgroundStorageKey,
  callBackgroundSupport,
  effectiveCallBackground,
  idFromProcessor,
  isCallBackgroundId,
  needsBackgroundImage,
  isLowPowerDevice,
  linearGradientLine,
  nextCallBackgroundOption,
  parseStoredCallBackground,
  presetForId,
  processorMatches,
  readStoredCallBackground,
  stopOffsets,
  writeStoredCallBackground,
} from "@/lib/call-background";

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const throwing = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
  removeItem: () => {
    throw new Error("SecurityError");
  },
};

describe("options", () => {
  it("are None, light blur, strong blur, your photo, then every preset, each once", () => {
    expect(CALL_BACKGROUND_IDS.slice(0, 4)).toEqual(["none", "blur-light", "blur-strong", "custom"]);
    expect(CALL_BACKGROUND_IDS.slice(4)).toEqual(CALL_BACKGROUND_PRESETS.map((p) => `image-${p.key}`));
    expect(new Set(CALL_BACKGROUND_IDS).size).toBe(CALL_BACKGROUND_IDS.length);
    for (const id of CALL_BACKGROUND_IDS) expect(isCallBackgroundId(id)).toBe(true);
  });

  it("the picker lists your photo only while one is kept on this device, in the same place", () => {
    expect(callBackgroundOptions(true)).toEqual(CALL_BACKGROUND_IDS);
    expect(callBackgroundOptions(false)).toEqual(CALL_BACKGROUND_IDS.filter((id) => id !== "custom"));
    expect(callBackgroundOptions(false)).not.toContain("custom");
    expect(callBackgroundOptions(true).indexOf("custom")).toBe(3);
  });

  it("which options need a picture", () => {
    expect(needsBackgroundImage("custom")).toBe(true);
    expect(needsBackgroundImage("image-sand")).toBe(true);
    for (const id of ["none", "blur-light", "blur-strong"] as const) expect(needsBackgroundImage(id)).toBe(false);
  });

  it("your photo without a photo kept on this device is None (waits while it is being read)", () => {
    expect(effectiveCallBackground("custom", "absent")).toBe("none");
    expect(effectiveCallBackground("custom", "unknown")).toBe("custom");
    expect(effectiveCallBackground("custom", "present")).toBe("custom");
    expect(effectiveCallBackground("blur-light", "absent")).toBe("blur-light");
  });

  it("presets are only our own colours (#rrggbb), never an image URL", () => {
    for (const preset of CALL_BACKGROUND_PRESETS) {
      const colours = preset.paint.kind === "solid" ? [preset.paint.color] : [...preset.paint.stops];
      for (const c of colours) expect(c, preset.key).toMatch(/^#[0-9a-f]{6}$/);
      expect(JSON.stringify(preset)).not.toMatch(/url\(|https?:|data:/i);
    }
  });

  it("presetForId finds a preset only for an image id", () => {
    expect(presetForId("image-ocean")?.key).toBe("ocean");
    expect(presetForId("none")).toBeNull();
    expect(presetForId("blur-light")).toBeNull();
  });
});

describe("persistence", () => {
  it("is per user, namespaced", () => {
    expect(callBackgroundStorageKey("u1")).toBe("yukon3t:callBackground:u1");
    const s = fakeStorage();
    expect(writeStoredCallBackground(s, "u1", "blur-strong")).toBe(true);
    expect(readStoredCallBackground(s, "u1")).toBe("blur-strong");
    expect(readStoredCallBackground(s, "u2")).toBe("none");
    writeStoredCallBackground(s, "u1", "custom");
    expect(s.data.get("yukon3t:callBackground:u1")).toBe("custom");
    expect(readStoredCallBackground(s, "u1")).toBe("custom");
  });

  it("None removes the entry", () => {
    const s = fakeStorage({ "yukon3t:callBackground:u1": "image-sand" });
    writeStoredCallBackground(s, "u1", "none");
    expect(s.data.size).toBe(0);
    expect(readStoredCallBackground(s, "u1")).toBe("none");
  });

  it("anything corrupt, old or removed reads as none", () => {
    for (const raw of [null, "", "blur", "image-", "image-nope", "BLUR-LIGHT", " none", '{"id":"blur-light"}', "x".repeat(5000)]) {
      expect(parseStoredCallBackground(raw)).toBe("none");
      const s = fakeStorage(raw === null ? {} : { "yukon3t:callBackground:u1": raw });
      expect(readStoredCallBackground(s, "u1")).toBe("none");
    }
    expect(parseStoredCallBackground(42)).toBe("none");
    expect(parseStoredCallBackground({})).toBe("none");
  });

  it("never throws: blocked storage reads none and reports a write it couldn't keep", () => {
    expect(readStoredCallBackground(throwing, "u1")).toBe("none");
    expect(writeStoredCallBackground(throwing, "u1", "blur-light")).toBe(false);
    expect(writeStoredCallBackground(throwing, "u1", "none")).toBe(false);
    expect(readStoredCallBackground(null, "u1")).toBe("none");
    expect(readStoredCallBackground(fakeStorage(), null)).toBe("none");
    expect(writeStoredCallBackground(fakeStorage(), null, "blur-light")).toBe(false);
  });
});

describe("feature detection", () => {
  it("Prebuilt (Collab) on a supported computer browser: supported", () => {
    expect(callBackgroundSupport({ renderer: "prebuilt", isNativeApp: false, dailySupportsVideoProcessing: true })).toBe("supported");
  });

  it("call-object surfaces need the CSP change while it isn't made", () => {
    expect(PAGE_WASM_ALLOWED).toBe(false);
    for (const renderer of ["direct", "custom"] as const) {
      expect(callBackgroundSupport({ renderer, isNativeApp: false, dailySupportsVideoProcessing: true })).toBe("needs_csp");
      expect(
        callBackgroundSupport({ renderer, isNativeApp: false, dailySupportsVideoProcessing: true, pageWasmAllowed: true }),
      ).toBe("supported");
    }
  });

  it("the app's WebView and every browser Daily refuses (or couldn't be asked) get no picker", () => {
    expect(callBackgroundSupport({ renderer: "prebuilt", isNativeApp: true, dailySupportsVideoProcessing: true })).toBe("native_app");
    expect(callBackgroundSupport({ renderer: "prebuilt", isNativeApp: false, dailySupportsVideoProcessing: false })).toBe(
      "unsupported_browser",
    );
    expect(callBackgroundSupport({ renderer: "prebuilt", isNativeApp: false, dailySupportsVideoProcessing: null })).toBe(
      "unsupported_browser",
    );
  });

  it("low-power hint only for 2 cores or 2 GB or less, when known", () => {
    expect(isLowPowerDevice({ hardwareConcurrency: 2 })).toBe(true);
    expect(isLowPowerDevice({ deviceMemory: 1 })).toBe(true);
    expect(isLowPowerDevice({ hardwareConcurrency: 8, deviceMemory: 8 })).toBe(false);
    expect(isLowPowerDevice({})).toBe(false);
    expect(isLowPowerDevice({ hardwareConcurrency: 0, deviceMemory: null })).toBe(false);
  });
});

describe("Daily settings", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;

  it("builds only video.processor, for the local input", () => {
    expect(callBackgroundInputSettings("none")).toEqual({ video: { processor: { type: "none" } } });
    expect(callBackgroundInputSettings("blur-light")).toEqual({
      video: { processor: { type: "background-blur", config: { strength: 0.5 } } },
    });
    expect(callBackgroundInputSettings("blur-strong")).toEqual({
      video: { processor: { type: "background-blur", config: { strength: 1 } } },
    });
    const image = callBackgroundInputSettings("image-ocean", jpeg);
    expect(image).toEqual({ video: { processor: { type: "background-image", config: { source: jpeg } } } });
    expect(Object.keys(image ?? {})).toEqual(["video"]);
    expect(Object.keys(image?.video ?? {})).toEqual(["processor"]);
  });

  it("blur strengths are inside Daily's (0, 1]", () => {
    for (const s of Object.values(CALL_BACKGROUND_BLUR_STRENGTH)) {
      expect(s).toBeGreaterThan(0);
      expect(s).toBeLessThanOrEqual(1);
    }
  });

  it("your photo goes to Daily exactly like our backgrounds: its JPEG bytes as config.source, never a URL", () => {
    expect(callBackgroundInputSettings("custom", jpeg)).toEqual({
      video: { processor: { type: "background-image", config: { source: jpeg } } },
    });
    expect(callBackgroundInputSettings("custom")).toBeNull();
    expect(callBackgroundInputSettings("custom", new ArrayBuffer(0))).toBeNull();
    expect(processorMatches({ video: { processor: { type: "background-image", config: {} } } }, "custom")).toBe(true);
    expect(processorMatches({ video: { processor: { type: "none" } } }, "custom")).toBe(false);
    expect(idFromProcessor({ type: "background-image", config: {} }, "custom")).toBe("custom");
  });

  it("a background without its picture is nothing to send (null)", () => {
    expect(callBackgroundInputSettings("image-ocean")).toBeNull();
    expect(callBackgroundInputSettings("image-ocean", new ArrayBuffer(0))).toBeNull();
  });

  it("processorMatches", () => {
    expect(processorMatches(null, "none")).toBe(true);
    expect(processorMatches({ video: { processor: { type: "none" } } }, "none")).toBe(true);
    expect(processorMatches({ video: { processor: { type: "background-blur", config: { strength: 0.5 } } } }, "blur-light")).toBe(true);
    expect(processorMatches({ video: { processor: { type: "background-blur", config: { strength: 0.5 } } } }, "blur-strong")).toBe(false);
    expect(processorMatches({ video: { processor: { type: "background-blur", config: {} } } }, "blur-strong")).toBe(true);
    expect(processorMatches({ video: { processor: { type: "background-image", config: {} } } }, "image-sand")).toBe(true);
    expect(processorMatches({ video: { processor: { type: "none" } } }, "image-sand")).toBe(false);
  });

  it("idFromProcessor maps the provider menu's changes, leaving a picture of theirs alone", () => {
    expect(idFromProcessor(undefined, "blur-light")).toBe("none");
    expect(idFromProcessor({ type: "background-blur", config: { strength: 0.3 } }, "none")).toBe("blur-light");
    expect(idFromProcessor({ type: "background-blur", config: {} }, "none")).toBe("blur-strong");
    expect(idFromProcessor({ type: "background-image", config: {} }, "image-night")).toBe("image-night");
    expect(idFromProcessor({ type: "background-image", config: {} }, "none")).toBeNull();
    expect(idFromProcessor({ type: "face-detection" }, "none")).toBeNull();
  });

  it("failure types", () => {
    expect(callBackgroundFailure("input-settings-error")).toBe("input");
    expect(callBackgroundFailure("video-processor-error")).toBe("processor");
    expect(callBackgroundFailure("video-processor-warning")).toBeNull();
    expect(callBackgroundFailure("screen-share-error")).toBeNull();
    expect(callBackgroundFailure(undefined)).toBeNull();
  });
});

describe("drawing", () => {
  it("CSS for swatches", () => {
    expect(callBackgroundCss({ kind: "solid", color: "#112233" })).toBe("#112233");
    expect(callBackgroundCss({ kind: "linear", angle: 90, stops: ["#000000", "#ffffff"] })).toBe(
      "linear-gradient(90deg, #000000, #ffffff)",
    );
    expect(callBackgroundCss({ kind: "radial", stops: ["#000000", "#ffffff"] })).toBe(
      "radial-gradient(circle farthest-corner at 50% 50%, #000000, #ffffff)",
    );
  });

  it("linear gradient line follows CSS angles", () => {
    const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-9);
    const down = linearGradientLine(180, 100, 50); // top to bottom
    close(down.x0, 50);
    close(down.y0, 0);
    close(down.x1, 50);
    close(down.y1, 50);
    const right = linearGradientLine(90, 100, 50); // left to right
    close(right.x0, 0);
    close(right.x1, 100);
    close(right.y0, 25);
  });

  it("stop offsets", () => {
    expect(stopOffsets(1)).toEqual([0]);
    expect(stopOffsets(2)).toEqual([0, 1]);
    expect(stopOffsets(3)).toEqual([0, 0.5, 1]);
  });
});

describe("keyboard", () => {
  it("arrows move and wrap, mirrored right-to-left; Home/End jump", () => {
    const last = CALL_BACKGROUND_IDS[CALL_BACKGROUND_IDS.length - 1];
    expect(nextCallBackgroundOption("none", "ArrowRight", false)).toBe("blur-light");
    expect(nextCallBackgroundOption("none", "ArrowLeft", false)).toBe(last);
    expect(nextCallBackgroundOption("none", "ArrowLeft", true)).toBe("blur-light");
    expect(nextCallBackgroundOption(last, "ArrowDown", false)).toBe("none");
    expect(nextCallBackgroundOption("blur-strong", "Home", false)).toBe("none");
    expect(nextCallBackgroundOption("none", "End", false)).toBe(last);
    expect(nextCallBackgroundOption("none", "Enter", false)).toBeUndefined();
  });

  it("moves through the options shown: your photo only when it is listed", () => {
    expect(nextCallBackgroundOption("blur-strong", "ArrowRight", false)).toBe("custom");
    expect(nextCallBackgroundOption("blur-strong", "ArrowRight", false, callBackgroundOptions(false))).toBe("image-studio");
    expect(nextCallBackgroundOption("image-studio", "ArrowLeft", false, callBackgroundOptions(true))).toBe("custom");
  });
});

describe("guards", () => {
  const FILES = [
    "src/lib/call-background.ts",
    "src/lib/call-background-image.ts",
    "src/lib/call-background-custom.ts",
    "src/lib/call-background-custom-image.ts",
    "src/lib/call-background-custom-store.ts",
    "src/lib/use-call-background.ts",
    "src/components/call-background-control.tsx",
  ];

  it("no remote image or script URL anywhere in the feature (backgrounds are drawn on the device)", () => {
    for (const file of FILES) {
      const source = read(file);
      expect(source, file).not.toMatch(/https?:\/\//);
      expect(source, file).not.toMatch(/\.(png|jpe?g|webp|gif)["'`]/i);
    }
  });

  it("the CSP is unchanged: no WebAssembly or Banuba opening in src/proxy.ts (owner decision pending, CLAUDE.md)", () => {
    const proxy = read("src/proxy.ts");
    expect(proxy).not.toMatch(/wasm-unsafe-eval/);
    expect(proxy).not.toMatch(/banuba/i);
    expect(proxy).toContain('"worker-src \'self\' blob:"');
    expect(proxy).toContain("frame-src 'self' https://*.daily.co");
  });
});
