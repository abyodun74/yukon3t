import { describe, expect, it } from "vitest";
import {
  DAILY_WEBRTC_UNSUPPORTED_MESSAGE,
  WebRtcUnavailableError,
  decideWebRtcSupport,
  isWebRtcUnavailable,
  readWebRtcSupportInputs,
  shouldEndCallForUnsupported,
  typeofWord,
  webRtcSupport,
  webRtcUnavailableContext,
  type WebRtcSupportInputs,
} from "@/lib/webrtc-support";

const SUPPORTED: WebRtcSupportInputs = {
  getUserMedia: "function",
  mediaStreamTrack: "function",
  rtcPeerConnection: "function",
  isSecureContext: true,
};

const TYPEOFS = ["function", "undefined", "object", "string", "number", "boolean", "symbol", "bigint", ""];

describe("decideWebRtcSupport", () => {
  it("supports a normal browser", () => {
    expect(decideWebRtcSupport(SUPPORTED)).toEqual({ supported: true });
  });

  it("is unsupported without getUserMedia (Lockdown Mode, an insecure page)", () => {
    expect(decideWebRtcSupport({ ...SUPPORTED, getUserMedia: "undefined" })).toEqual({
      supported: false,
      reason: "no_get_user_media",
    });
  });

  it("is unsupported without MediaStreamTrack", () => {
    expect(decideWebRtcSupport({ ...SUPPORTED, mediaStreamTrack: "undefined" })).toEqual({
      supported: false,
      reason: "no_media_stream_track",
    });
  });

  it("never decides on RTCPeerConnection or isSecureContext (daily-js doesn't)", () => {
    for (const rtc of TYPEOFS) {
      for (const secure of [true, false, undefined]) {
        expect(decideWebRtcSupport({ ...SUPPORTED, rtcPeerConnection: rtc, isSecureContext: secure })).toEqual({
          supported: true,
        });
      }
    }
  });

  it("matches daily-js's rule for every combination of typeof values (only 'undefined' is missing)", () => {
    for (const gum of TYPEOFS) {
      for (const mst of TYPEOFS) {
        for (const rtc of TYPEOFS) {
          const result = decideWebRtcSupport({ getUserMedia: gum, mediaStreamTrack: mst, rtcPeerConnection: rtc, isSecureContext: false });
          expect(result.supported, `${gum}/${mst}/${rtc}`).toBe(gum !== "undefined" && mst !== "undefined");
        }
      }
    }
  });

  it("holds on random input strings (fuzz)", () => {
    let seed = 7;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const pick = () => (rand() < 0.3 ? "undefined" : rand() < 0.5 ? "function" : String.fromCharCode(32 + Math.floor(rand() * 90)).repeat(Math.floor(rand() * 5)));
    for (let i = 0; i < 2000; i++) {
      const inputs = { getUserMedia: pick(), mediaStreamTrack: pick(), rtcPeerConnection: pick(), isSecureContext: rand() < 0.5 };
      const result = decideWebRtcSupport(inputs);
      expect(result.supported).toBe(inputs.getUserMedia !== "undefined" && inputs.mediaStreamTrack !== "undefined");
    }
  });
});

describe("readWebRtcSupportInputs / webRtcSupport", () => {
  it("reads a browser-like scope", () => {
    const scope = {
      navigator: { mediaDevices: { getUserMedia: () => undefined } },
      MediaStreamTrack: function MediaStreamTrack() {},
      RTCPeerConnection: function RTCPeerConnection() {},
      isSecureContext: true,
    };
    expect(readWebRtcSupportInputs(scope)).toEqual(SUPPORTED);
    expect(webRtcSupport(scope)).toEqual({ supported: true });
  });

  it("an iPhone with Lockdown Mode: no mediaDevices, no MediaStreamTrack", () => {
    const scope = { navigator: {}, isSecureContext: true };
    expect(readWebRtcSupportInputs(scope)).toEqual({
      getUserMedia: "undefined",
      mediaStreamTrack: "undefined",
      rtcPeerConnection: "undefined",
      isSecureContext: true,
    });
    expect(webRtcSupport(scope)).toEqual({ supported: false, reason: "no_get_user_media" });
  });

  it("mediaDevices without getUserMedia", () => {
    const scope = { navigator: { mediaDevices: {} }, MediaStreamTrack: function MediaStreamTrack() {} };
    expect(webRtcSupport(scope)).toEqual({ supported: false, reason: "no_get_user_media" });
  });

  it("no navigator (server rendering) is unknown, never unsupported", () => {
    expect(readWebRtcSupportInputs({})).toBeNull();
    expect(webRtcSupport({})).toEqual({ supported: true });
    expect(webRtcSupport({ navigator: undefined })).toEqual({ supported: true });
  });

  it("a throwing mediaDevices getter counts as present, never blocks", () => {
    const navigator = {};
    Object.defineProperty(navigator, "mediaDevices", {
      get() {
        throw new Error("nope");
      },
    });
    const scope = { navigator, MediaStreamTrack: function MediaStreamTrack() {} };
    expect(readWebRtcSupportInputs(scope)?.getUserMedia).toBe("other");
    expect(webRtcSupport(scope)).toEqual({ supported: true });
  });

  it("a non-boolean isSecureContext reads as unknown", () => {
    expect(readWebRtcSupportInputs({ navigator: {}, isSecureContext: "yes" })?.isSecureContext).toBeUndefined();
  });

  it("works on the real global scope without throwing", () => {
    expect(() => webRtcSupport()).not.toThrow();
  });
});

describe("isWebRtcUnavailable", () => {
  it("recognizes daily-js's own throw and our typed error", () => {
    expect(isWebRtcUnavailable(new Error(DAILY_WEBRTC_UNSUPPORTED_MESSAGE))).toBe(true);
    expect(isWebRtcUnavailable(new Error("WebRTC not supported or suppressed"))).toBe(true);
    expect(isWebRtcUnavailable(DAILY_WEBRTC_UNSUPPORTED_MESSAGE)).toBe(true);
    expect(isWebRtcUnavailable({ message: `Error: ${DAILY_WEBRTC_UNSUPPORTED_MESSAGE}` })).toBe(true);
    const typed = new WebRtcUnavailableError({ cause: new Error(DAILY_WEBRTC_UNSUPPORTED_MESSAGE) });
    expect(isWebRtcUnavailable(typed)).toBe(true);
    expect(typed.reason).toBe("webrtc_unavailable");
    expect(typed.name).toBe("WebRtcUnavailableError");
  });

  it("is false for every other failure (those keep their retries and reports)", () => {
    for (const err of [
      new Error("Duplicate DailyIframe instances are not allowed"),
      new Error("prewarm_slot_busy"),
      new Error("join failed"),
      new Error("WebRTC"),
      new TypeError("Failed to fetch"),
      "network",
      null,
      undefined,
      42,
      {},
      { message: 42 },
    ]) {
      expect(isWebRtcUnavailable(err), String(err)).toBe(false);
    }
  });

  it("never throws on a hostile error object", () => {
    const hostile = {};
    Object.defineProperty(hostile, "message", {
      get() {
        throw new Error("boom");
      },
    });
    expect(isWebRtcUnavailable(hostile)).toBe(false);
  });
});

describe("webRtcUnavailableContext", () => {
  it("is fixed words and booleans only", () => {
    const context = webRtcUnavailableContext(
      "prewarm",
      { getUserMedia: "undefined", mediaStreamTrack: "undefined", rtcPeerConnection: "function", isSecureContext: true },
      { isNative: true, platform: "ios" },
    );
    expect(context).toEqual({
      stage: "prewarm",
      getUserMedia: "undefined",
      mediaStreamTrack: "undefined",
      rtcPeerConnection: "function",
      isSecureContext: "true",
      native: true,
      platform: "ios",
    });
  });

  it("reduces anything unexpected to a fixed word", () => {
    const context = webRtcUnavailableContext(
      "setup",
      { getUserMedia: "https://room.daily.co/secret", mediaStreamTrack: "symbol", rtcPeerConnection: "", isSecureContext: undefined },
      { isNative: false, platform: "user@example.com" },
    );
    expect(context).toEqual({
      stage: "setup",
      getUserMedia: "other",
      mediaStreamTrack: "other",
      rtcPeerConnection: "other",
      isSecureContext: "unknown",
      native: false,
      platform: "other",
    });
    expect(webRtcUnavailableContext("start", null, { isNative: false, platform: "web" })).toMatchObject({
      getUserMedia: "other",
      platform: "web",
    });
  });

  it("typeofWord keeps only the fixed set", () => {
    expect(["function", "undefined", "object", "string", "x"].map(typeofWord)).toEqual([
      "function",
      "undefined",
      "object",
      "other",
      "other",
    ]);
  });
});

describe("shouldEndCallForUnsupported", () => {
  it("ends an accepted call once, only for 'unsupported' with a call id", () => {
    expect(shouldEndCallForUnsupported("unsupported", "c1", null)).toBe(true);
    expect(shouldEndCallForUnsupported("unsupported", "c1", "c1")).toBe(false);
    expect(shouldEndCallForUnsupported("unsupported", "c2", "c1")).toBe(true);
    expect(shouldEndCallForUnsupported("unsupported", undefined, null)).toBe(false);
    expect(shouldEndCallForUnsupported("unsupported", "", null)).toBe(false);
    for (const other of [null, "join", "media", "UNSUPPORTED", ""]) {
      expect(shouldEndCallForUnsupported(other, "c1", null), String(other)).toBe(false);
    }
  });

  it("simulated re-renders end each call exactly once", () => {
    let ended: string | null = null;
    const ends: string[] = [];
    const states: Array<[string | null, string | undefined]> = [
      [null, "c1"],
      ["unsupported", "c1"],
      ["unsupported", "c1"],
      ["unsupported", "c1"],
      ["join", "c1"],
      ["unsupported", "c1"],
      ["unsupported", undefined],
    ];
    for (const [joinError, callId] of states) {
      if (shouldEndCallForUnsupported(joinError, callId, ended)) {
        ended = callId;
        ends.push(callId);
      }
    }
    expect(ends).toEqual(["c1"]);
  });
});
