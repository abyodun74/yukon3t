import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Behaviour of CallButton's every exit against the caller's prewarm (src/lib/call-prewarm.ts), with a fake Daily
 * that follows daily-js's real one-instance rule (src/lib/testing/fake-daily.ts). The invariant under test: the
 * caller's microphone/camera is never live, nor its call object joined, without the "Calling" sheet on screen.
 *
 * There is no DOM in this test environment, so React is replaced by a tiny hooks runtime below (state, refs,
 * memo/callback, effects with cleanups, useSyncExternalStore) that renders CallButton to a plain element tree; the
 * tests press its buttons by calling their onClick.
 */

const h = vi.hoisted(() => {
  type Hook = { v?: unknown; deps?: unknown[]; cleanup?: (() => void) | void; unsub?: () => void; current?: unknown };
  type Instance = {
    hooks: Hook[];
    idx: number;
    pending: Array<{ k: number; fn: () => (() => void) | void }>;
    render: () => void;
    tree: unknown;
    dirty: boolean;
    rendering: boolean;
    scheduled: boolean;
    unmounted: boolean;
  };
  let current: Instance | null = null;
  const changed = (a?: unknown[], b?: unknown[]) =>
    !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));

  function schedule(inst: Instance) {
    if (inst.unmounted) return;
    if (inst.rendering) {
      inst.dirty = true;
      return;
    }
    if (inst.scheduled) return;
    inst.scheduled = true;
    queueMicrotask(() => {
      inst.scheduled = false;
      if (!inst.unmounted) inst.render();
    });
  }

  function hook(): [Instance, number] {
    const inst = current;
    if (!inst) throw new Error("hook outside render");
    return [inst, inst.idx++];
  }

  const react = {
    useState(init: unknown) {
      const [inst, k] = hook();
      if (!inst.hooks[k]) inst.hooks[k] = { v: typeof init === "function" ? (init as () => unknown)() : init };
      const slot = inst.hooks[k];
      const set = (update: unknown) => {
        if (inst.unmounted) return;
        const next = typeof update === "function" ? (update as (v: unknown) => unknown)(slot.v) : update;
        if (Object.is(next, slot.v)) return;
        slot.v = next;
        schedule(inst);
      };
      return [slot.v, set];
    },
    useRef(init: unknown) {
      const [inst, k] = hook();
      if (!inst.hooks[k]) inst.hooks[k] = { current: init };
      return inst.hooks[k];
    },
    useMemo(fn: () => unknown, deps: unknown[]) {
      const [inst, k] = hook();
      const prev = inst.hooks[k];
      if (!prev || changed(prev.deps, deps)) inst.hooks[k] = { v: fn(), deps };
      return inst.hooks[k].v;
    },
    useCallback(fn: unknown, deps: unknown[]) {
      return react.useMemo(() => fn, deps);
    },
    useEffect(fn: () => (() => void) | void, deps?: unknown[]) {
      const [inst, k] = hook();
      const prev = inst.hooks[k];
      if (!prev || !deps || changed(prev.deps, deps)) {
        inst.pending.push({ k, fn });
        inst.hooks[k] = { deps, cleanup: prev?.cleanup };
      }
    },
    useLayoutEffect(fn: () => (() => void) | void, deps?: unknown[]) {
      react.useEffect(fn, deps);
    },
    useSyncExternalStore(subscribe: (cb: () => void) => () => void, get: () => unknown) {
      const [inst, k] = hook();
      if (!inst.hooks[k]) inst.hooks[k] = { unsub: subscribe(() => schedule(inst)) };
      return get();
    },
  };

  function mount<P>(Comp: (props: P) => unknown, props: P) {
    const inst: Instance = {
      hooks: [],
      idx: 0,
      pending: [],
      tree: null,
      dirty: false,
      rendering: false,
      scheduled: false,
      unmounted: false,
      render() {
        do {
          inst.dirty = false;
          inst.idx = 0;
          inst.rendering = true;
          current = inst;
          try {
            inst.tree = Comp(props);
          } finally {
            current = null;
            inst.rendering = false;
          }
        } while (inst.dirty);
        const effects = inst.pending.splice(0);
        for (const { k, fn } of effects) {
          const slot = inst.hooks[k];
          if (typeof slot.cleanup === "function") slot.cleanup();
          slot.cleanup = fn();
        }
      },
    };
    inst.render();
    return {
      get tree() {
        return inst.tree;
      },
      unmount() {
        inst.unmounted = true;
        for (const slot of inst.hooks) {
          if (slot && typeof slot.cleanup === "function") slot.cleanup();
          if (slot?.unsub) slot.unsub();
        }
      },
    };
  }

  return { react, mount };
});

const Fragment = Symbol.for("react.fragment");
const jsx = (type: unknown, props: Record<string, unknown>) => ({ type, props: props ?? {} });
const createElement = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) =>
  jsx(type, { ...(props ?? {}), children: children.length <= 1 ? children[0] : children });
vi.mock("react", () => ({ ...h.react, Fragment, createElement, default: { ...h.react, Fragment, createElement } }));
vi.mock("react/jsx-runtime", () => ({ jsx, jsxs: jsx, Fragment }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: jsx, Fragment }));

const fake = vi.hoisted(() => ({ daily: null as unknown as ReturnType<typeof import("@/lib/testing/fake-daily").createFakeDaily> }));
vi.mock("@daily-co/daily-js", async () => {
  const { createFakeDaily } = await import("@/lib/testing/fake-daily");
  fake.daily = createFakeDaily();
  return { default: fake.daily };
});

const actions = vi.hoisted(() => ({
  startCall: vi.fn(),
  getCallStatus: vi.fn(),
  endCall: vi.fn(),
  endCallDurably: vi.fn(),
  startSession: vi.fn(),
  endSession: vi.fn(),
}));
vi.mock("@/app/actions/calls", () => ({
  startCall: actions.startCall,
  getCallStatus: actions.getCallStatus,
  endCall: actions.endCall,
}));
vi.mock("@/lib/end-call-durably", () => ({ endCallDurably: actions.endCallDurably }));
vi.mock("@/lib/call-session", () => ({
  useCallSession: () => ({ startSession: actions.startSession, endSession: actions.endSession }),
}));
vi.mock("@/lib/stale-build-client", () => ({ useReloadHold: () => {} }));
vi.mock("@/lib/ringback", () => ({ startRingback: () => {}, stopRingback: () => {} }));
const Sheet = vi.hoisted(() => function Sheet() {});
vi.mock("@/components/sheet", () => ({ Sheet }));
vi.mock("@/components/overlay-root", () => ({
  OverlayPortal: function OverlayPortal() {},
  useOverlayZ: () => 120,
  useParentOverlayLayer: () => null,
}));
vi.mock("@/lib/overlay-registry", () => ({ closeAllOverlays: () => {} }));
vi.mock("@/components/user-link", () => ({ UserAvatar: function UserAvatar() {} }));
vi.mock("@/lib/realtime-client", () => ({ useRealtimeEvent: () => {} }));
vi.mock("@/lib/realtime-channels", () => ({ REALTIME_CHANNELS: { callSignal: (id: string) => `call:${id}` } }));
vi.mock("lucide-react", () => ({ Phone: () => null, PhoneOff: () => null, Video: () => null }));
vi.mock("@/lib/i18n/locales", () => ({
  byCode: (m: Record<string, string>, code?: string) => (code && m[code]) || m.other,
  format: (s: string) => s,
}));
vi.mock("@/components/calls-text", () => ({
  useCallsText: () => ({
    t: {
      someone: "Someone",
      button: {
        voiceCall: "Voice call",
        voiceCallUnnamed: "Voice call",
        videoCall: "Video call",
        videoCallUnnamed: "Video call",
        callingLabel: "Calling",
        callingLabelUnnamed: "Calling",
        ringing: "Ringing",
        calling: "Calling",
        cancel: "Cancel",
        duplicateLabel: "Already calling",
        duplicateTitle: "Already calling",
        duplicateTitleUnnamed: "Already calling",
        duplicateBody: "body",
        cancelAndRetry: "Cancel and retry",
        neverMind: "Never mind",
        declined: "declined",
        declinedUnnamed: "declined",
        replied: "replied",
        repliedUnnamed: "replied",
        alreadyRinging: "already ringing",
        ended: "ended",
        errors: { other: "Couldn't start the call" },
      },
      direct: { errors: { unsupported: "Calls can't run here" } },
      switchPrompt: { ok: "OK" },
    },
  }),
}));
// The node test runtime has a `navigator` but no WebRTC: the device is "supported" unless a test says otherwise.
const webrtc = vi.hoisted(() => ({ supported: true, reported: [] as string[] }));
vi.mock("@/lib/webrtc-support", () => ({
  webRtcSupport: () => (webrtc.supported ? { supported: true } : { supported: false, reason: "no_get_user_media" }),
}));
vi.mock("@/lib/webrtc-support-report", () => ({
  reportWebRtcUnavailable: (stage: string) => webrtc.reported.push(stage),
}));

const { CallButton } = await import("@/components/call-button");
const { prewarmCall, takePrewarmedCall, cancelPrewarm } = await import("@/lib/call-prewarm");
const { isCallStartLocked, CALL_START_TIMEOUT_MS } = await import("@/lib/call-start-lock");

type El = { type: unknown; props: Record<string, unknown> };
type Button = { label: string; disabled: boolean; onClick: () => void };

function textOf(node: unknown): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  const el = node as El;
  return el.props ? textOf(el.props.children) : "";
}

/** Everything a person could see/press: a closed Sheet hides its content. */
function collect(node: unknown, out: { buttons: Button[]; sheets: string[] }) {
  if (node == null || typeof node === "boolean" || typeof node === "string" || typeof node === "number") return;
  if (Array.isArray(node)) return node.forEach((n) => collect(n, out));
  const el = node as El;
  if (el.type === Sheet) {
    if (!el.props.open) return;
    out.sheets.push(String(el.props.ariaLabel));
  }
  if (el.type === "button") {
    out.buttons.push({
      label: String(el.props["aria-label"] ?? textOf(el.props.children)).trim(),
      disabled: Boolean(el.props.disabled),
      onClick: el.props.onClick as () => void,
    });
  }
  collect(el.props.children, out);
}

function view(m: { tree: unknown }) {
  const out = { buttons: [] as Button[], sheets: [] as string[] };
  collect(m.tree, out);
  return out;
}

function press(m: { tree: unknown }, label: string) {
  const button = view(m).buttons.find((b) => b.label === label);
  if (!button) throw new Error(`no "${label}" button on screen`);
  // A disabled button gets no click in a browser.
  if (!button.disabled) button.onClick();
}

const flush = async (n = 6) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const ok = (callId: string) => ({ error: null, callId, roomUrl: `https://x.daily.co/${callId}`, token: "t", type: "VIDEO" });
const props = { calleeId: "callee", calleeName: "Ana", calleeAvatarUrl: null, currentUserId: "me" };
const mounted: Array<{ unmount: () => void }> = [];
function mountButton() {
  const m = h.mount(CallButton as unknown as (p: typeof props) => unknown, props);
  mounted.push(m);
  return m;
}

/** No microphone/camera live and no call object joined, unless a "Calling" sheet is on screen. */
function expectNothingLiveWithoutUi(...buttons: Array<{ tree: unknown }>) {
  const ringingOnScreen = buttons.some((b) => view(b).sheets.includes("Calling"));
  if (!ringingOnScreen) {
    expect(fake.daily.live()).toEqual([]);
    expect(fake.daily.created.filter((c) => !c.destroyed && c.state === "joined-meeting")).toEqual([]);
  }
}

let keysUsed: string[] = [];
beforeEach(async () => {
  await import("@daily-co/daily-js");
  fake.daily.reset();
  Object.values(actions).forEach((fn) => fn.mockReset());
  actions.endCall.mockResolvedValue({ error: null });
  actions.getCallStatus.mockResolvedValue({ status: "RINGING" });
  keysUsed = [];
  webrtc.supported = true;
  webrtc.reported = [];
});

afterEach(async () => {
  while (mounted.length) mounted.pop()!.unmount();
  for (const key of keysUsed) cancelPrewarm(key);
  vi.useRealTimers();
  await flush();
  expect(isCallStartLocked()).toBe(false);
});

describe("CallButton on a device that can't run calls (no WebRTC)", () => {
  it("says so instead of placing the call: no startCall, no lock held, no prewarm", async () => {
    webrtc.supported = false;
    const row = mountButton();
    press(row, "Video call");
    await flush();
    expect(actions.startCall).not.toHaveBeenCalled();
    expect(isCallStartLocked()).toBe(false);
    expect(fake.daily.created).toEqual([]);
    expect(view(row).sheets).toEqual(["Calls can't run here"]);
    expect(webrtc.reported).toEqual(["start"]);
    press(row, "OK");
    await flush();
    expect(view(row).sheets).toEqual([]);
  });
});

describe("CallButton: the caller's prewarm never outlives the call UI", () => {
  it("a double tap, and a tap on another row's video button, start exactly one call", async () => {
    keysUsed = ["call:A", "call:B"];
    const rowA = mountButton();
    const rowB = mountButton();
    const first = deferred<ReturnType<typeof ok>>();
    actions.startCall.mockReturnValueOnce(first.promise).mockResolvedValue({ error: "already_calling", existingCallId: "A" });

    // Same tick, before any re-render could disable anything.
    press(rowA, "Voice call");
    press(rowA, "Voice call");
    press(rowB, "Video call");
    await flush();
    expect(actions.startCall).toHaveBeenCalledTimes(1);
    // Visibly disabled on every row while it starts.
    expect(view(rowA).buttons.filter((b) => b.label.endsWith("call")).every((b) => b.disabled)).toBe(true);
    expect(view(rowB).buttons.filter((b) => b.label.endsWith("call")).every((b) => b.disabled)).toBe(true);

    first.resolve(ok("A"));
    await flush();
    expect(view(rowA).sheets).toContain("Calling");
    expect(fake.daily.live()).toHaveLength(1);
    // Still one call while it rings.
    press(rowB, "Voice call");
    await flush();
    expect(actions.startCall).toHaveBeenCalledTimes(1);

    press(rowA, "Cancel");
    await flush();
    expect(actions.endCallDurably).toHaveBeenCalledWith("A");
    expectNothingLiveWithoutUi(rowA, rowB);
    expect(fake.daily.registry.size).toBe(0);
    expect(view(rowB).buttons.find((b) => b.label === "Voice call")!.disabled).toBe(false);
  });

  it("Never mind on 'already calling' leaves no prewarm of that call joined", async () => {
    keysUsed = ["call:X"];
    const row = mountButton();
    // A prewarm for X this page still holds with no "Calling" sheet for it (what a second tap used to leave).
    prewarmCall("call:X", { roomUrl: "https://x.daily.co/X", token: "t", type: "VIDEO" });
    await flush();
    expect(fake.daily.live()).toHaveLength(1);
    actions.startCall.mockResolvedValue({ error: "already_calling", existingCallId: "X" });

    press(row, "Voice call");
    await flush();
    expect(view(row).sheets).toContain("Already calling");
    press(row, "Never mind");
    await flush();
    expectNothingLiveWithoutUi(row);
    expect(fake.daily.registry.size).toBe(0);
  });

  it("Cancel and retry ends the old call's prewarm before the new call's prewarm needs the slot", async () => {
    keysUsed = ["call:X", "call:Y"];
    const row = mountButton();
    prewarmCall("call:X", { roomUrl: "https://x.daily.co/X", token: "t", type: "VIDEO" });
    await flush();
    actions.startCall
      .mockResolvedValueOnce({ error: "already_calling", existingCallId: "X" })
      .mockResolvedValueOnce(ok("Y"));

    press(row, "Voice call");
    await flush();
    press(row, "Cancel and retry");
    await flush(12);
    expect(actions.endCall).toHaveBeenCalledWith("X");
    expect(view(row).sheets).toContain("Calling");
    // X is gone, and Y's prewarm actually joined (no "Duplicate DailyIframe instances" / slot busy).
    expect(fake.daily.created[0].destroyed).toBe(true);
    await expect(takePrewarmedCall("call:Y")).resolves.toMatchObject({ state: "joined-meeting" });
    expect(fake.daily.live()).toHaveLength(1);
  });

  it("unmounting while startCall is still in flight ends that call and never prewarms it", async () => {
    keysUsed = ["call:U"];
    const row = mountButton();
    const pending = deferred<ReturnType<typeof ok>>();
    actions.startCall.mockReturnValue(pending.promise);
    press(row, "Video call");
    await flush();
    mounted.pop()!.unmount();
    expect(isCallStartLocked()).toBe(false);

    pending.resolve(ok("U"));
    await flush();
    expect(actions.endCallDurably).toHaveBeenCalledWith("U");
    expect(fake.daily.created).toHaveLength(0);
    expect(takePrewarmedCall("call:U")).toBeUndefined();
  });

  it("unmounting while ringing destroys the prewarm and ends the call", async () => {
    keysUsed = ["call:R"];
    const row = mountButton();
    actions.startCall.mockResolvedValue(ok("R"));
    press(row, "Video call");
    await flush();
    expect(fake.daily.live()).toHaveLength(1);
    mounted.pop()!.unmount();
    await flush();
    expect(actions.endCallDurably).toHaveBeenCalledWith("R");
    expect(fake.daily.live()).toEqual([]);
    expect(fake.daily.registry.size).toBe(0);
  });

  it("cancel while the prewarm is still joining destroys it as soon as it exists", async () => {
    keysUsed = ["call:J"];
    fake.daily.options.joinMode = "manual";
    const row = mountButton();
    actions.startCall.mockResolvedValue(ok("J"));
    press(row, "Video call");
    await flush();
    expect(fake.daily.created).toHaveLength(1);
    expect(fake.daily.created[0].state).toBe("joining-meeting");
    press(row, "Cancel");
    await flush();
    expectNothingLiveWithoutUi(row);
    expect(fake.daily.registry.size).toBe(0);
  });

  it("a startCall that answers after the timeout (still pending when given up on) is ended, never rung or prewarmed", async () => {
    keysUsed = ["call:T"];
    vi.useFakeTimers();
    const row = mountButton();
    const pending = deferred<ReturnType<typeof ok>>();
    actions.startCall.mockReturnValue(pending.promise);
    press(row, "Voice call");
    await vi.advanceTimersByTimeAsync(CALL_START_TIMEOUT_MS + 1);
    // Told it failed, and the buttons work again.
    expect(isCallStartLocked()).toBe(false);
    expect(view(row).buttons.find((b) => b.label === "Voice call")!.disabled).toBe(false);

    pending.resolve(ok("T"));
    await vi.advanceTimersByTimeAsync(10);
    expect(actions.endCallDurably).toHaveBeenCalledWith("T");
    expect(view(row).sheets).not.toContain("Calling");
    expect(fake.daily.created).toHaveLength(0);
  });

  it("a startCall that throws releases the lock and shows an error, with nothing prewarmed", async () => {
    const row = mountButton();
    actions.startCall.mockRejectedValue(new Error("network"));
    press(row, "Voice call");
    await flush();
    expect(isCallStartLocked()).toBe(false);
    expect(fake.daily.created).toHaveLength(0);
    expect(textOf(row.tree)).toContain("Couldn't start the call");
  });
});

const { sessionSwitch } = await import("@/lib/session-switch-instance");

describe("CallButton's ring is an ongoing session for 'Do you want to end current session and answer?'", () => {
  const arrival = (log: string[]) => ({
    key: "call:IN",
    kind: "call" as const,
    name: "Bo",
    keep: () => {
      log.push("keep");
    },
    join: () => {
      log.push("join");
    },
  });

  it("an incoming call answered while this call rings asks first; Keep leaves the ring and its prewarm untouched", async () => {
    keysUsed = ["call:R"];
    const row = mountButton();
    actions.startCall.mockResolvedValue(ok("R"));
    press(row, "Voice call");
    await flush();
    expect(view(row).sheets).toContain("Calling");
    expect(sessionSwitch.sessions().map((s) => s.kind)).toEqual(["outgoingCall"]);

    const log: string[] = [];
    expect(sessionSwitch.arrive(arrival(log))).toBe("prompt");
    sessionSwitch.keepCurrent();
    await flush();
    expect(log).toEqual(["keep"]);
    expect(actions.endCallDurably).not.toHaveBeenCalled();
    expect(view(row).sheets).toContain("Calling");
    expect(fake.daily.live()).toHaveLength(1);
    press(row, "Cancel");
    await flush();
  });

  it("End and answer cancels the ring exactly like Cancel (durable endCall, prewarm destroyed) before joining", async () => {
    keysUsed = ["call:R"];
    const row = mountButton();
    actions.startCall.mockResolvedValue(ok("R"));
    press(row, "Voice call");
    await flush();
    const log: string[] = [];
    sessionSwitch.arrive(arrival(log));
    await sessionSwitch.endAndAnswer();
    expect(actions.endCallDurably).toHaveBeenCalledWith("R");
    expect(view(row).sheets).not.toContain("Calling");
    expect(fake.daily.registry.size).toBe(0);
    expect(log).toEqual(["join"]);
    expect(sessionSwitch.hasOngoingSession()).toBe(false);
  });
});
