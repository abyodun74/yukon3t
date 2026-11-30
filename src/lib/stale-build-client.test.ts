import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STALE_BUILD_RELOAD_KEY } from "./stale-build";
import { RELOAD_DRAFT_STASH_KEY } from "./reload-draft-stash";
import { CALL_ACCEPT_INTENT_KEY } from "./stale-call-accept";

// The browser half of the stale-build reload (stale-build-client.ts), on a minimal fake page: a few text fields, a
// sessionStorage, location.reload, /api/build-id. Each test loads a fresh copy of the module (its state is per page).

class FakeField {
  value = "";
  disabled = false;
  readOnly = false;
  type = "text";
  attrs: Record<string, string> = {};
  getAttribute(name: string) {
    return this.attrs[name] ?? null;
  }
}
class FakeInput extends FakeField {}
class FakeTextArea extends FakeField {}

type Page = {
  fields: FakeField[];
  modalOpen: boolean;
  storage: Map<string, string>;
  reload: ReturnType<typeof vi.fn>;
  serverBuildId: string | null;
  fetchHangs: boolean;
  fetchCalls: number;
};

let page: Page;

function textarea(value: string, draftKey?: string) {
  const el = new FakeTextArea();
  el.value = value;
  if (draftKey) el.attrs["data-reload-draft"] = draftKey;
  return el;
}

function input(value: string, attrs: Record<string, string> = {}, type = "text") {
  const el = new FakeInput();
  el.value = value;
  el.type = type;
  el.attrs = attrs;
  return el;
}

async function loadClient() {
  vi.resetModules();
  const client = await import("./stale-build-client");
  const holds = await import("./stale-build");
  const stash = await import("./reload-draft-stash");
  const sessions = await import("./session-switch-instance");
  return { client, holds, stash, sessions };
}

beforeEach(() => {
  page = {
    fields: [],
    modalOpen: false,
    storage: new Map(),
    reload: vi.fn(),
    serverBuildId: "new-build",
    fetchHangs: false,
    fetchCalls: 0,
  };
  vi.stubEnv("APP_BUILD_ID", "old-build");
  vi.stubGlobal("HTMLInputElement", FakeInput);
  vi.stubGlobal("HTMLTextAreaElement", FakeTextArea);
  vi.stubGlobal("document", {
    querySelectorAll: (selector: string) => (selector === "input, textarea" ? page.fields : []),
    querySelector: (selector: string) => (selector === '[aria-modal="true"]' && page.modalOpen ? {} : null),
  });
  const location = { pathname: "/home", search: "", reload: page.reload, replace: vi.fn() };
  vi.stubGlobal("window", { location });
  vi.stubGlobal("location", location);
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => page.storage.get(k) ?? null,
    setItem: (k: string, v: string) => void page.storage.set(k, v),
    removeItem: (k: string) => void page.storage.delete(k),
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      page.fetchCalls += 1;
      if (page.fetchHangs) return new Promise(() => {});
      if (page.serverBuildId === null) throw new TypeError("Failed to fetch");
      return { ok: true, json: async () => ({ buildId: page.serverBuildId }) };
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const staleActionError = Object.assign(new Error('Server Action "abc" was not found on the server.'), {
  name: "UnrecognizedActionError",
});

describe("a swallowed Server Action failure (the presence heartbeat)", () => {
  it("ignores every other error, with no build check at all", async () => {
    const { client } = await loadClient();
    expect(client.noteStaleActionError(new Error("Failed to fetch"))).toBe(false);
    expect(client.noteStaleActionError(undefined)).toBe(false);
    await Promise.resolve();
    expect(page.fetchCalls).toBe(0);
    expect(client.getStaleUpdateSnapshot()).toEqual({ pending: false, actionsFailing: false, callsAffected: false });
  });

  it("reloads a page that is a build behind when nothing is in the way", async () => {
    const { client } = await loadClient();
    expect(client.noteStaleActionError(staleActionError)).toBe(true);
    await vi.waitFor(() => expect(page.reload).toHaveBeenCalledTimes(1));
    expect(JSON.parse(page.storage.get(STALE_BUILD_RELOAD_KEY) ?? "{}").target).toBe("new-build");
  });

  it("never reloads when the server is on the same build (a real bug, not staleness)", async () => {
    page.serverBuildId = "old-build";
    const { client } = await loadClient();
    client.noteStaleActionError(staleActionError);
    await vi.waitFor(() => expect(page.fetchCalls).toBe(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(page.reload).not.toHaveBeenCalled();
    expect(client.getStaleUpdateSnapshot().pending).toBe(false);
  });

  it("keeps every existing block and shows the banner instead: unsent text", async () => {
    page.fields = [textarea("half a message")];
    const { client } = await loadClient();
    client.noteStaleActionError(staleActionError);
    await vi.waitFor(() => expect(client.getStaleUpdateSnapshot().pending).toBe(true));
    expect(page.reload).not.toHaveBeenCalled();
    expect(client.getStaleUpdateSnapshot().actionsFailing).toBe(true);
  });

  it("keeps every existing block: a call or live session, uploads, attached media, an open sheet", async () => {
    for (const block of ["session", "work", "media", "modal", "callHold"] as const) {
      const { client, holds, sessions } = await loadClient();
      const release =
        block === "session"
          ? sessions.sessionSwitch.register({ key: "voice:1", kind: "voiceRoom", leave: () => {} })
          : block === "work"
            ? holds.holdReload("work")
            : block === "media"
              ? holds.holdReload("media")
              : block === "callHold"
                ? holds.holdReload("call")
                : null;
      page.modalOpen = block === "modal";
      client.noteStaleActionError(staleActionError);
      await vi.waitFor(() => expect(client.getStaleUpdateSnapshot().pending, block).toBe(true));
      expect(page.reload, block).not.toHaveBeenCalled();
      release?.();
      page.modalOpen = false;
    }
  });
});

describe("a ring check that can't reach the server (no ring or Accept known to exist)", () => {
  it("uses the strict automatic rules: typed text the stash could keep still blocks the reload", async () => {
    page.fields = [textarea("my post", "post::")];
    const { client, stash } = await loadClient();
    stash.setReloadDraftOwner("u1");
    expect(client.noteStaleActionError(staleActionError, { callsAffected: true })).toBe(true);
    await vi.waitFor(() => expect(client.getStaleUpdateSnapshot().pending).toBe(true));
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.storage.has(RELOAD_DRAFT_STASH_KEY)).toBe(false);
    // The banner can say calls are affected.
    expect(client.getStaleUpdateSnapshot()).toEqual({ pending: true, actionsFailing: true, callsAffected: true });
  });
});

describe("drafts only count as kept when they will really be back", () => {
  it("a field without a draft key (an inline comment box, a post with a background) is unpreserved", async () => {
    page.fields = [textarea("reply under a feed post")];
    const { client, stash } = await loadClient();
    stash.setReloadDraftOwner("u1");
    expect(client.getStalePageInventory()).toMatchObject({ unpreservedText: true, drafts: {} });
    expect(await client.recoverStaleForCall({ userId: "u1", acceptCallId: "c1", actionFailed: true })).toBe("blocked");
    expect(page.reload).not.toHaveBeenCalled();
  });

  it("a reload that would land on a just-tapped notification's page keeps nothing (that composer isn't there)", async () => {
    page.fields = [textarea("my post", "post::")];
    page.storage.set("yukon3t:push-tap", JSON.stringify({ url: "/messages/abc", at: Date.now() }));
    const { client, stash } = await loadClient();
    stash.setReloadDraftOwner("u1");
    expect(client.getStalePageInventory()).toMatchObject({ unpreservedText: true, drafts: {} });
  });

  it("stores the page with its query string (a Circle channel), so the draft only comes back on that same channel", async () => {
    page.fields = [textarea("hello", "post:c1:ch2")];
    const { client, stash } = await loadClient();
    stash.setReloadDraftOwner("u1");
    (window.location as { search: string }).search = "?channel=two";
    expect(await client.recoverStaleForCall({ userId: "u1", acceptCallId: "c1", actionFailed: true })).toBe("reloading");
    expect(JSON.parse(page.storage.get(RELOAD_DRAFT_STASH_KEY) ?? "{}").path).toBe("/home?channel=two");
  });
});

describe("loop guard", () => {
  it("never reloads twice for the same build, and the banner never offers a reload the guard would refuse", async () => {
    page.storage.set(STALE_BUILD_RELOAD_KEY, JSON.stringify({ target: "new-build", at: Date.now() - 10 * 60_000 }));
    const { client } = await loadClient();
    client.noteStaleActionError(staleActionError);
    await vi.waitFor(() => expect(page.fetchCalls).toBe(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(page.reload).not.toHaveBeenCalled();
    expect(client.getStaleUpdateSnapshot().pending).toBe(false);
    expect(client.reloadFromBanner(true)).toBe(false);
  });

  it("holds a newer build back within the cooldown after the last reload (old/new responses flapping)", async () => {
    page.storage.set(STALE_BUILD_RELOAD_KEY, JSON.stringify({ target: "other-build", at: Date.now() - 1_000 }));
    const { client } = await loadClient();
    expect(await client.recoverStaleForCall({ userId: "u1", acceptCallId: "c1", actionFailed: true })).toBe("unknown");
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.storage.has(CALL_ACCEPT_INTENT_KEY)).toBe(false);
  });
});

describe("the banner's tap", () => {
  async function pendingWith(setup: () => void) {
    setup();
    const loaded = await loadClient();
    loaded.stash.setReloadDraftOwner("u1");
    loaded.client.noteStaleActionError(staleActionError);
    await vi.waitFor(() => expect(loaded.client.getStaleUpdateSnapshot().pending).toBe(true));
    return loaded;
  }

  it("stashes composer drafts for this user and reloads", async () => {
    const { client } = await pendingWith(() => {
      page.fields = [textarea("my post", "post::"), textarea("chat text", "kept")];
    });
    const inventory = client.getStalePageInventory();
    expect(inventory.unpreservedText).toBe(false);
    expect(client.reloadFromBanner(false)).toBe(true);
    expect(page.reload).toHaveBeenCalledTimes(1);
    const stash = JSON.parse(page.storage.get(RELOAD_DRAFT_STASH_KEY) ?? "{}");
    expect(stash).toMatchObject({ userId: "u1", path: "/home", entries: { "post::": "my post" } });
    // The chat composer keeps its own draft; nothing of it goes into the stash.
    expect(Object.keys(stash.entries)).toEqual(["post::"]);
    expect(client.getStaleUpdateSnapshot().pending).toBe(false);
  });

  it("never stashes a password or a verification code, and asks before losing them", async () => {
    const { client } = await pendingWith(() => {
      page.fields = [input("123456", { autocomplete: "one-time-code", "data-reload-draft": "post::" }), input("pw", {}, "password")];
    });
    expect(client.getStalePageInventory().unpreservedText).toBe(true);
    expect(client.reloadFromBanner(false)).toBe(false);
    expect(page.reload).not.toHaveBeenCalled();
    expect(client.reloadFromBanner(true)).toBe(true);
    expect(page.storage.has(RELOAD_DRAFT_STASH_KEY)).toBe(false);
  });

  it("asks before discarding attached media, and never reloads over an upload or a session even when confirmed", async () => {
    const { client, holds, sessions, stash } = await loadClient();
    stash.setReloadDraftOwner("u1");
    const media = holds.holdReload("media");
    client.noteStaleActionError(staleActionError);
    await vi.waitFor(() => expect(client.getStaleUpdateSnapshot().pending).toBe(true));
    // Automatic reloads wait for attached media.
    expect(page.reload).not.toHaveBeenCalled();
    expect(client.reloadFromBanner(false)).toBe(false);
    const work = holds.holdReload("work");
    expect(client.reloadFromBanner(true)).toBe(false);
    work();
    const session = sessions.sessionSwitch.register({ key: "call:1", kind: "call", leave: () => {} });
    expect(client.reloadFromBanner(true)).toBe(false);
    session();
    expect(page.reload).not.toHaveBeenCalled();
    expect(client.reloadFromBanner(true)).toBe(true);
    media();
  });

  it("treats composer text as unpreserved when nobody is signed in (no stash without an owner)", async () => {
    page.fields = [textarea("guest text", "post::")];
    const { client, stash } = await loadClient();
    stash.setReloadDraftOwner(null);
    expect(client.getStalePageInventory()).toMatchObject({ unpreservedText: true, drafts: {} });
  });
});

describe("calls on a page a build behind", () => {
  it("reloads at once and carries the Accept across, for this user and this call only", async () => {
    const { client } = await loadClient();
    const result = await client.recoverStaleForCall({ userId: "u1", acceptCallId: "call-9", actionFailed: true });
    expect(result).toBe("reloading");
    expect(page.reload).toHaveBeenCalledTimes(1);
    expect(JSON.parse(page.storage.get(CALL_ACCEPT_INTENT_KEY) ?? "{}")).toMatchObject({
      userId: "u1",
      callId: "call-9",
      action: "accept",
    });
  });

  it("carries a Decline the same way, so the reloaded page sends it instead of ringing again", async () => {
    const { client } = await loadClient();
    expect(
      await client.recoverStaleForCall({ userId: "u1", acceptCallId: "call-4", carryAction: "decline", actionFailed: true }),
    ).toBe("reloading");
    expect(JSON.parse(page.storage.get(CALL_ACCEPT_INTENT_KEY) ?? "{}")).toMatchObject({ callId: "call-4", action: "decline" });
  });

  it("reloads over composer text it can put back (stashed first), never over anything else", async () => {
    page.fields = [textarea("typing", "comment:p:")];
    const loaded = await loadClient();
    loaded.stash.setReloadDraftOwner("u1");
    expect(await loaded.client.recoverStaleForCall({ userId: "u1", acceptCallId: "c", actionFailed: true })).toBe(
      "reloading",
    );
    expect(JSON.parse(page.storage.get(RELOAD_DRAFT_STASH_KEY) ?? "{}").entries).toEqual({ "comment:p:": "typing" });
  });

  it("never ends another session: blocked, no intent stored, the banner says calls can't connect", async () => {
    const { client, sessions } = await loadClient();
    const release = sessions.sessionSwitch.register({ key: "live:1", kind: "liveHost", leave: () => {} });
    const result = await client.recoverStaleForCall({ userId: "u1", acceptCallId: "c1", actionFailed: true });
    expect(result).toBe("blocked");
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.storage.has(CALL_ACCEPT_INTENT_KEY)).toBe(false);
    expect(client.getStaleUpdateSnapshot()).toEqual({ pending: true, actionsFailing: true, callsAffected: true });
    release();
  });

  it("is blocked by text it can't put back, unsent media, uploads and open sheets", async () => {
    for (const block of ["text", "media", "work", "modal"] as const) {
      page.fields = block === "text" ? [textarea("edit form")] : [];
      page.modalOpen = block === "modal";
      const { client, holds } = await loadClient();
      const release = block === "media" ? holds.holdReload("media") : block === "work" ? holds.holdReload("work") : null;
      expect(await client.recoverStaleForCall({ userId: "u1", acceptCallId: "c1", actionFailed: true }), block).toBe(
        "blocked",
      );
      expect(page.reload, block).not.toHaveBeenCalled();
      release?.();
    }
  });

  it("fails open: a build check that times out, fails or says current changes nothing", async () => {
    vi.useFakeTimers();
    page.fetchHangs = true;
    let loaded = await loadClient();
    const pending = loaded.client.recoverStaleForCall({ userId: "u1", acceptCallId: "c1", actionFailed: true });
    await vi.advanceTimersByTimeAsync(loaded.client.CALL_BUILD_CHECK_TIMEOUT_MS);
    expect(await pending).toBe("unknown");
    vi.useRealTimers();

    page.fetchHangs = false;
    page.serverBuildId = null;
    loaded = await loadClient();
    expect(await loaded.client.recoverStaleForCall({ userId: "u1", actionFailed: true })).toBe("unknown");

    page.serverBuildId = "old-build";
    loaded = await loadClient();
    expect(await loaded.client.recoverStaleForCall({ userId: "u1", actionFailed: true })).toBe("current");

    expect(page.reload).not.toHaveBeenCalled();
    expect(page.storage.has(CALL_ACCEPT_INTENT_KEY)).toBe(false);
  });

  it("offline counts as unknown without even asking", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    const { client } = await loadClient();
    expect(await client.checkBuildForCall()).toBe("unknown");
    expect(page.fetchCalls).toBe(0);
  });

  it("does nothing once the moment has passed (stillWanted false)", async () => {
    const { client } = await loadClient();
    expect(await client.recoverStaleForCall({ userId: "u1", actionFailed: false, stillWanted: () => false })).toBe(
      "skipped",
    );
    expect(page.reload).not.toHaveBeenCalled();
  });

  it("primes the check when a call rings, at most once per interval, without reloading", async () => {
    page.serverBuildId = "old-build";
    const { client } = await loadClient();
    client.primeBuildCheckForCall();
    client.primeBuildCheckForCall();
    await vi.waitFor(() => expect(page.fetchCalls).toBe(1));
    expect(page.reload).not.toHaveBeenCalled();
  });
});
