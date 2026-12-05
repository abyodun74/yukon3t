import { describe, expect, it } from "vitest";
import { getCallBackgroundChoice, initialCallBackgroundSettings, setCallBackgroundChoice } from "@/lib/use-call-background";

// The join-time settings (CallFrame's initialInputSettings): the stored choice only where Daily can apply it.
// In node there is no localStorage (as with blocked storage): the choice still holds for the page, in memory.

describe("initialCallBackgroundSettings", () => {
  it("carries the choice into join() on a supported Collab session", () => {
    setCallBackgroundChoice("u-join", "blur-light");
    expect(getCallBackgroundChoice("u-join")).toBe("blur-light");
    expect(initialCallBackgroundSettings("u-join", { supportsVideoProcessing: true }, "prebuilt")).toEqual({
      video: { processor: { type: "background-blur", config: { strength: 0.5 } } },
    });
  });

  it("nothing for None, an unsupported browser, a call-object surface or no user", () => {
    setCallBackgroundChoice("u-none", "none");
    expect(initialCallBackgroundSettings("u-none", { supportsVideoProcessing: true }, "prebuilt")).toBeUndefined();
    setCallBackgroundChoice("u-x", "blur-strong");
    expect(initialCallBackgroundSettings("u-x", { supportsVideoProcessing: false }, "prebuilt")).toBeUndefined();
    expect(initialCallBackgroundSettings("u-x", null, "prebuilt")).toBeUndefined();
    expect(initialCallBackgroundSettings("u-x", { supportsVideoProcessing: true }, "direct")).toBeUndefined();
    expect(initialCallBackgroundSettings("u-x", { supportsVideoProcessing: true }, "custom")).toBeUndefined();
    expect(initialCallBackgroundSettings(null, { supportsVideoProcessing: true }, "prebuilt")).toBeUndefined();
  });

  it("a background picture that can't be drawn joins without one (never a broken setting)", () => {
    setCallBackgroundChoice("u-img", "image-ocean");
    expect(initialCallBackgroundSettings("u-img", { supportsVideoProcessing: true }, "prebuilt")).toBeUndefined();
  });

  it("choices are per user", () => {
    setCallBackgroundChoice("a", "blur-strong");
    setCallBackgroundChoice("b", "image-sand");
    expect(getCallBackgroundChoice("a")).toBe("blur-strong");
    expect(getCallBackgroundChoice("b")).toBe("image-sand");
    expect(getCallBackgroundChoice(null)).toBe("none");
  });
});
