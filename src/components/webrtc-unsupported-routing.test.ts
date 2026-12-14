import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { callsEn } from "@/lib/i18n/en/calls";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";

// Source guards: a device whose web view has no WebRTC (iPhone Lockdown Mode, src/lib/webrtc-support.ts) gets an
// honest sentence, never "check your connection", and nothing keeps retrying or cold-starting a call it can't run.
const read = (file: string) =>
  readFileSync(path.resolve(import.meta.dirname, "..", file), "utf8").replace(/\r\n/g, "\n");
const direct = read("components/direct-call-frame.tsx");
const live = read("components/live-video-frame.tsx");
const prebuilt = read("components/call-frame.tsx");
const incoming = read("components/incoming-call-listener.tsx");
const button = read("components/call-button.tsx");
const voiceRoom = read("components/circle-voice-room.tsx");
const prewarm = read("lib/call-prewarm.ts");
const session = read("lib/call-session.tsx");

/** The body of the `.catch((err: unknown) => {` block that contains `marker`. */
function catchBlockWith(source: string, marker: string): string {
  const at = source.indexOf(marker);
  expect(at, marker).toBeGreaterThan(-1);
  const start = source.lastIndexOf(".catch((err: unknown) => {", at);
  expect(start).toBeGreaterThan(-1);
  return source.slice(start, at + marker.length);
}

describe("DirectCallFrame on a device without WebRTC", () => {
  it("has an 'unsupported' join error, rendered through the localized errors map", () => {
    expect(direct).toMatch(/useState<"media" \| "join" \| "unsupported" \| null>/);
    expect(direct).toContain("{t.errors[joinError]}");
    expect(callsEn.direct.errors.unsupported).toMatch(/^Calls can't run here\./);
    expect(callsEn.direct.errors.unsupported).toContain("Lockdown Mode");
    expect(callsEn.direct.errors.unsupported).not.toMatch(/connection/i);
  });

  it("a prewarm that failed with it shows the message and never cold-starts", () => {
    const block = catchBlockWith(direct, "coldStart();\n        });");
    const unsupported = block.indexOf("if (isWebRtcUnavailable(err)) {");
    expect(unsupported).toBeGreaterThan(-1);
    const branch = block.slice(unsupported, block.indexOf("}", block.indexOf("return;", unsupported)));
    expect(branch).toContain('setJoinError("unsupported")');
    expect(branch).toContain('reportWebRtcUnavailable("prewarm")');
    expect(branch).toContain("return;");
    expect(branch).not.toContain("coldStart");
    expect(unsupported).toBeLessThan(block.lastIndexOf("coldStart();"));
  });

  it("the cold start's setup failure says 'unsupported' and is not an error report", () => {
    const block = catchBlockWith(direct, 'setJoinError("join");\n        });');
    const unsupported = block.indexOf("if (isWebRtcUnavailable(err)) {");
    expect(unsupported).toBeGreaterThan(-1);
    expect(unsupported).toBeLessThan(block.indexOf("captureError("));
    expect(block.slice(unsupported, block.indexOf("captureError("))).toContain('setJoinError("unsupported")');
  });
});

describe("every answer on a device without WebRTC declines instead", () => {
  it("acceptCall checks first, before the session prompt and before respondToCall(callId, true)", () => {
    const start = incoming.indexOf("const acceptCall = useCallback(async (callId: string, confirmed = false) => {");
    expect(start).toBeGreaterThan(-1);
    const body = incoming.slice(start, incoming.indexOf("respondToCall(callId, true", start));
    const check = body.indexOf("if (!webRtcSupport().supported) {");
    expect(check).toBeGreaterThan(-1);
    // Before the "end current session and answer?" prompt and before the answer is tracked or sent.
    expect(check).toBeLessThan(body.indexOf("sessionSwitch.arrive("));
    expect(check).toBeLessThan(body.indexOf("answers.begin(callId)"));
    const branch = body.slice(check, body.indexOf("return;", check) + "return;".length);
    // Declined like "Keep current": declineCall (respondToCall false, CallKit ended, card dismissed) + noteKept.
    expect(branch).toContain("void keepCurrentRef.current(callId);");
    expect(branch).toContain('reportWebRtcUnavailable("answer");');
    expect(branch).toContain("setUnsupportedNotice(true);");
  });

  it("keepCurrent is noteKept + the ordinary decline (respondToCall false, CallKit, card dismissed)", () => {
    expect(incoming).toMatch(/const keepCurrent = useCallback\(\s*async \(callId: string\) => \{\s*answers\.noteKept\(callId\);\s*await declineCall\(callId\)/);
    const decline = incoming.slice(incoming.indexOf("const declineCall = useCallback"), incoming.indexOf("const keepCurrent = useCallback"));
    expect(decline).toContain("await respondToCall(callId, false, currentCallDevice());");
    expect(decline).toContain("void callKitRing.declinedHere(callId);");
    expect(decline).toContain("setIncoming((current) => (current?.id === callId ? null : current));");
  });

  it("the sentence stays up after the card is gone (an Accept from CallKit or the notification)", () => {
    const early = incoming.slice(incoming.indexOf("if (!incoming || incoming.id === activeCall?.callId"));
    expect(early.slice(0, 700)).toMatch(
      /if \(!unsupportedNotice\) return null;[\s\S]*<CallUnsupportedNotice\s*text=\{calls\.direct\.errors\.unsupported\}[\s\S]*onDismiss=\{\(\) => setUnsupportedNotice\(false\)\}/,
    );
  });
});

describe("DirectCallFrame ends an already-accepted call it can't run", () => {
  it("ends it once on the server through endCallDurably, keyed on the call id, leaving the frame up", () => {
    expect(direct).toContain('import { endCallDurably } from "@/lib/end-call-durably";');
    expect(direct).toMatch(
      /useEffect\(\(\) => \{\s*if \(!shouldEndCallForUnsupported\(joinError, callId, endedForUnsupportedRef\.current\)\) return;\s*endedForUnsupportedRef\.current = callId;\s*endCallDurably\(callId\);\s*\}, \[joinError, callId\]\);/,
    );
    // It does not hang up the session (the frame and its message stay until Leave).
    const effect = direct.slice(direct.indexOf("if (!shouldEndCallForUnsupported("), direct.indexOf("}, [joinError, callId]);"));
    expect(effect).not.toMatch(/finish|onLeave|endCallRef/);
  });
});

describe("createCallObjectWhenReady and prewarmCall", () => {
  it("throw WebRtcUnavailableError instead of retrying", () => {
    expect(prewarm).toContain("if (isWebRtcUnavailable(err)) throw new WebRtcUnavailableError({ cause: err });");
  });
});

describe("other Daily frames and entry points", () => {
  it("LiveVideoFrame words it with the same sentence", () => {
    expect(live).toMatch(/useState<"join" \| "unsupported" \| null>/);
    expect(live).toContain("calls.direct.errors[joinError]");
    expect(live).toContain('setJoinError("unsupported")');
  });

  it("CallFrame (Collab, voice rooms) catches daily-js's throw and shows the sentence", () => {
    expect(prebuilt).toContain("if (!isWebRtcUnavailable(err)) throw err;");
    expect(prebuilt).toContain("calls.direct.errors.unsupported");
  });

  it("Leave still ends a live/prebuilt session that never got a call object", () => {
    expect(session).toMatch(/const call = dailyCallRef\.current;\s*if \(!call\) \{\s*finishSession\(current\.key\);/);
  });

  it("the ring card hides Accept and says why; the prewarm is skipped", () => {
    expect(incoming).toContain("const callsUnsupported = !webRtcSupport().supported;");
    expect(incoming).toMatch(/\{!callsUnsupported && \(\s*<button\s*type="button"\s*onClick=\{accept\}/);
    expect(incoming).toContain("calls.direct.errors.unsupported");
    expect(incoming).toMatch(/if \(!webRtcSupport\(\)\.supported\) \{\s*reportWebRtcUnavailable\("ring"\);\s*return;/);
  });

  it("placing a call or joining a voice room checks first", () => {
    expect(button).toMatch(/function call\(type: CallType\) \{[\s\S]{0,400}if \(!webRtcSupport\(\)\.supported\) \{[\s\S]{0,120}setState\(\{ phase: "unsupported" \}\);\s*return;/);
    expect(voiceRoom).toMatch(/if \(!webRtcSupport\(\)\.supported\) \{[\s\S]{0,120}setError\(calls\.direct\.errors\.unsupported\);\s*return;\s*\}\s*const result = await joinCircleVoiceRoom/);
  });
});

describe("the sentence in every language", () => {
  it("exists, is not the English one outside English, and keeps the product name", () => {
    for (const [locale, dictionary] of Object.entries(DICTIONARIES)) {
      const text = (dictionary as { calls: typeof callsEn }).calls.direct.errors.unsupported;
      expect(text.trim(), locale).not.toBe("");
      expect(text, locale).toContain("YuKon3t");
      expect(text, locale).toContain("Safari");
      if (locale !== "en") expect(text, locale).not.toBe(callsEn.direct.errors.unsupported);
    }
  });
});
