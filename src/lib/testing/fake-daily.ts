/**
 * Test stand-in for daily-js 0.91.0, following the library's real rules (checked in its dist):
 * - createCallObject() throws "Duplicate DailyIframe instances are not allowed" while ANY instance is still
 *   registered (strictMode, the default);
 * - with `webRtcSuppressed` (no getUserMedia / MediaStreamTrack: iPhone Lockdown Mode) it throws "WebRTC not
 *   supported or suppressed" first, before the duplicate check, as daily-js's constructor does;
 * - join() starts the local devices (microphone unless startAudioOff, camera unless startVideoOff);
 * - destroy() runs leave() first (tracks stop, a pending join fails) and only deregisters the instance at the very
 *   end; getCallInstance() returns a registered instance until then.
 * Only imported by tests.
 */
export type FakeCall = {
  id: number;
  state: string;
  micOn: boolean;
  camOn: boolean;
  destroyed: boolean;
  join: (opts: { startAudioOff?: boolean; startVideoOff?: boolean }) => Promise<void>;
  /** Finishes a join started while `joinMode` was "manual". */
  settleJoin: (ok: boolean) => void;
  destroy: () => Promise<void>;
  meetingState: () => string;
  setLocalAudio: (on: boolean) => FakeCall;
  setLocalVideo: (on: boolean) => FakeCall;
  on: () => FakeCall;
  off: () => FakeCall;
};

export function createFakeDaily() {
  const registry = new Set<FakeCall>();
  const created: FakeCall[] = [];
  const options = {
    /** "auto": a join resolves on the next tick; "manual": it waits for settleJoin. */
    joinMode: "auto" as "auto" | "manual",
    /** A destroy whose leave() never finishes (the instance stays registered for good). */
    leaveHangs: false,
    /** This web view has no WebRTC: every createCallObject() throws daily-js's "WebRTC not supported or suppressed". */
    webRtcSuppressed: false,
  };
  let nextId = 1;

  function createCallObject(): FakeCall {
    if (options.webRtcSuppressed) throw new Error("WebRTC not supported or suppressed");
    if (registry.size > 0) throw new Error("Duplicate DailyIframe instances are not allowed");
    let rejectJoin: ((err: Error) => void) | null = null;
    let resolveJoin: (() => void) | null = null;
    const call: FakeCall = {
      id: nextId++,
      state: "new",
      micOn: false,
      camOn: false,
      destroyed: false,
      join(opts) {
        call.state = "joining-meeting";
        call.micOn = !opts.startAudioOff;
        call.camOn = !opts.startVideoOff;
        return new Promise<void>((resolve, reject) => {
          resolveJoin = () => {
            if (call.destroyed || call.state === "left-meeting") return reject(new Error("destroyed"));
            call.state = "joined-meeting";
            resolve();
          };
          rejectJoin = reject;
          if (options.joinMode === "auto") setTimeout(() => resolveJoin?.(), 0);
        });
      },
      settleJoin(ok) {
        if (ok) resolveJoin?.();
        else rejectJoin?.(new Error("join failed"));
      },
      async destroy() {
        // leave(): devices stop and a join still in flight fails...
        await Promise.resolve();
        call.micOn = false;
        call.camOn = false;
        call.state = "left-meeting";
        rejectJoin?.(new Error("destroyed"));
        if (options.leaveHangs) await new Promise(() => {});
        await Promise.resolve();
        // ...and only then is the instance deregistered.
        call.destroyed = true;
        registry.delete(call);
      },
      meetingState: () => call.state,
      setLocalAudio(on) {
        call.micOn = on;
        return call;
      },
      setLocalVideo(on) {
        call.camOn = on;
        return call;
      },
      on: () => call,
      off: () => call,
    };
    registry.add(call);
    created.push(call);
    return call;
  }

  return {
    options,
    created,
    registry,
    createCallObject,
    getCallInstance: (): FakeCall | undefined => [...registry][0],
    /** Instances whose microphone or camera is live. */
    live: () => created.filter((c) => c.micOn || c.camOn),
    reset() {
      registry.clear();
      created.length = 0;
      options.joinMode = "auto";
      options.leaveHangs = false;
      options.webRtcSuppressed = false;
    },
  };
}
