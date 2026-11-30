import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Every way a call or live session can ARRIVE while another one is going goes through sessionSwitch.arrive
// ("Do you want to end current session and answer?", src/lib/session-switch.ts), and every kind of ongoing session is
// registered for it. Source guards: these components need a DOM and native plugins to run.

const read = (p: string) => readFileSync(path.resolve(import.meta.dirname, "..", p), "utf8");
const listener = read("components/incoming-call-listener.tsx");

function body(src: string, start: string): string {
  const at = src.indexOf(start);
  expect(at, start).toBeGreaterThan(-1);
  return src.slice(at, at + 4000);
}

describe("incoming calls: every answer path asks first", () => {
  const accept = body(listener, "const acceptCall = useCallback(async (callId: string, confirmed = false) => {");

  it("acceptCall asks sessionSwitch.arrive before it claims or sends the answer, unless the user already confirmed", () => {
    const ask = accept.indexOf("sessionSwitch.arrive(");
    expect(ask).toBeGreaterThan(-1);
    expect(ask).toBeLessThan(accept.indexOf("answers.begin(callId)"));
    expect(ask).toBeLessThan(accept.indexOf("respondToCall(callId, true"));
    expect(accept).toMatch(/if \(verdict !== "proceed"\) return;/);
    expect(accept).toMatch(/join: \(\) => acceptCallRef\.current\(callId, true\)/);
    // Keep current = Decline, so the caller isn't left ringing.
    expect(accept).toMatch(/keep: \(\) => keepCurrentRef\.current\(callId\)/);
    expect(listener).toMatch(/answers\.noteKept\(callId\);\s*await declineCall\(callId\)/);
  });

  it("the in-app card's Accept, CallKit, the Android notification / deep link and the ring check's auto-accept all go through acceptCall", () => {
    expect(listener).toMatch(/async function accept\(\) \{[\s\S]{0,120}await acceptCall\(incoming\.id\)/);
    expect(listener).toMatch(/if \(answers\.noteOutOfAppAnswer\(callId\)\) void acceptCall\(callId\);/);
    expect(listener).toMatch(/if \(action === "accept"\) answeredOutOfApp\(callId\);/);
    expect(listener).toMatch(/addListener\("callAnswered", \(event\) => \{\s*answeredOutOfApp\(event\.callId\)/);
    expect(listener).toMatch(/pending\?\.answered\.forEach\(answeredOutOfApp\)/);
    expect(listener).toMatch(/if \(decision === "accept"\) \{\s*void acceptCallRef\.current\(call\.id\);/);
    // acceptCall is the only place respondToCall(…, true) is sent from.
    expect(listener.match(/respondToCall\(callId, true/g)).toHaveLength(1);
  });

  it("a second call still rings (its card is shown) during a call answered here", () => {
    expect(listener).not.toMatch(/if \(activeCall\) return null;/);
    expect(listener).toMatch(/incoming\.id === activeCall\?\.callId/);
    expect(listener).toMatch(/useRealtimeEvent\(REALTIME_CHANNELS\.callSignal\(currentUserId\), "changed", onCallSignal/);
  });

  it("a prompted call that stops ringing closes the prompt (caller cancelled, timed out)", () => {
    expect(listener).toMatch(/result\.status !== "RINGING"\) sessionSwitch\.arrivalGone\(key\)/);
    expect(listener).toMatch(/expiresInMs: CALL_PROMPT_TIMEOUT_MS/);
  });

  it("no callee prewarm while another session is going (it would compete for Daily's one instance)", () => {
    expect(listener).toMatch(/const busy = useHasOngoingSession\(\);/);
    expect(listener).toMatch(/if \(busy \|\| !incoming\?\.roomUrl \|\| !incoming\.calleeToken\) return;/);
  });
});

describe("live stage invites ask first", () => {
  const room = read("components/live-stream-room.tsx");
  it("Accept asks sessionSwitch.arrive with this stream's own key, and only then answers", () => {
    const answer = body(room, "function answerInvite(accept: boolean) {");
    expect(answer).toMatch(/key: `live:\$\{liveStreamId\}`,\s*kind: "liveInvite"/);
    expect(answer.indexOf("sessionSwitch.arrive(")).toBeLessThan(answer.indexOf("answerInviteNow(accept)"));
    expect(answer).toMatch(/keep: \(\) => \{\}/);
  });
  it("a live stream left for an invite elsewhere doesn't send the person Home", () => {
    expect(room).toMatch(/const forInvite = sessionSwitch\.isLeavingFor\("liveInvite"\);/);
    expect(room).toMatch(/if \(!forInvite\) router\.push\("\/home"\);/);
  });
});

describe("every ongoing session is registered", () => {
  it("the call UI's session (1:1 / group call, live stream hosted or watched, Collab), leaving through leaveCallSession", () => {
    const provider = read("lib/call-session.tsx");
    expect(provider).toMatch(/sessionSwitch\.register\(\{/);
    expect(provider).toMatch(/"liveHost"/);
    expect(provider).toMatch(/return leaveCallSession\(\{/);
    // GlobalCallFrame's leave handlers run a session's onLeave once, never for a session that is no longer shown.
    const frame = read("components/global-call-frame.tsx");
    expect(frame).not.toMatch(/session\.onLeave\(\)/);
    expect(frame.match(/finishSession\(session\.key\)/g)).toHaveLength(3);
  });
  it("Circle voice rooms and the user's own outgoing ring", () => {
    expect(read("components/circle-voice-room.tsx")).toMatch(/sessionSwitch\.register\(\{ key: `voice:\$\{channelId\}`, kind: "voiceRoom"/);
    expect(read("components/call-button.tsx")).toMatch(/key: `outgoing:\$\{ringingCallId\}`,\s*kind: "outgoingCall"/);
  });
});

describe("the prompt", () => {
  const prompt = read("components/session-switch-prompt.tsx");
  it("is mounted once, for members, in the root layout", () => {
    const layout = read("app/layout.tsx");
    expect(layout.match(/<SessionSwitchPrompt \/>/g)).toHaveLength(1);
    expect(layout).toMatch(/\{member && <SessionSwitchPrompt \/>\}/);
  });
  it("sits above the ring and the call, isn't closed by a call starting, and every dismissal keeps the current session", () => {
    expect(prompt).toMatch(/layer="sessionSwitch"/);
    expect(prompt).toMatch(/closeOnCallStart=\{false\}/);
    expect(prompt).toMatch(/useBackDismiss\(asking, \(\) => sessionSwitch\.keepCurrent\(\)\)/);
    expect(prompt).toMatch(/if \(state\.phase === "asking"\) sessionSwitch\.keepCurrent\(\);/);
    expect(prompt).not.toMatch(/onClose=\{\(\) => void sessionSwitch\.endAndAnswer/);
  });
});
