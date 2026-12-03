import { describe, expect, it, vi } from "vitest";
import { createCanvasRenderer } from "@/components/games/cue-canvas";
import { newCueGame } from "@/lib/games/cue/rules";

// Regression (render check, Games hub Phase 5): the 2D fallback canvas is created while hidden, so its first
// measurement is a 320 x 180 default; it must re-measure once it is shown at its real size, or the whole table is a
// blurry upscale.

describe("the 2D cue table", () => {
  it("re-measures its drawing buffer when its on-screen size changes", () => {
    vi.stubGlobal("window", { devicePixelRatio: 2 });
    const ctx = new Proxy({}, { get: () => () => {} , set: () => true });
    const canvas = { clientWidth: 0, clientHeight: 0, width: 300, height: 150, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 400 }) };
    const r = createCanvasRenderer(canvas as unknown as HTMLCanvasElement);
    const scene = { game: "pool" as const, balls: newCueGame("pool", 1).balls, hideCue: true, aim: null, place: null };
    r.setScene(scene);
    expect([canvas.width, canvas.height]).toEqual([640, 360]);
    canvas.clientWidth = 640;
    canvas.clientHeight = 400;
    r.setScene({ ...scene });
    expect([canvas.width, canvas.height]).toEqual([1280, 800]);
    vi.unstubAllGlobals();
  });
});
