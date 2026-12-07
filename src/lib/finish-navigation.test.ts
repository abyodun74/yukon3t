import { describe, expect, it, vi } from "vitest";
import { FINISH_BACK_FALLBACK_MS, FINISH_REPLACE_LAND_MS, finishFormAt, type FinishOptions } from "./finish-navigation";
import { installNavDepthTracking, NAV_DEPTH_KEY, NAV_PREV_KEY } from "./nav-depth";

function fakeWindow(state: unknown, href = "https://yukon3t.com/circles/new?parent=main") {
  const listeners = new Set<() => void>();
  const timers: Array<{ id: number; fn: () => void; at: number; done: boolean }> = [];
  let now = 0;
  let nextId = 1;
  const win = {
    history: { state },
    location: { href },
    addEventListener: (type: string, fn: () => void) => {
      if (type === "popstate") listeners.add(fn);
    },
    removeEventListener: (type: string, fn: () => void) => {
      if (type === "popstate") listeners.delete(fn);
    },
    setTimeout: (fn: () => void, ms = 0) => {
      const id = nextId++;
      timers.push({ id, fn, at: now + ms, done: false });
      return id;
    },
    clearTimeout: (id: number) => {
      const t = timers.find((x) => x.id === id);
      if (t) t.done = true;
    },
  };
  const advance = (ms: number) => {
    now += ms;
    for (const t of timers) if (!t.done && t.at <= now) {
      t.done = true;
      t.fn();
    }
  };
  const popstate = () => [...listeners].forEach((fn) => fn());
  return { win: win as never, advance, popstate, listeners, location: win.location };
}

const router = () => ({ back: vi.fn(), replace: vi.fn(), refresh: vi.fn() });

describe("finishFormAt", () => {
  it("opened from the main Circle: steps back (no second copy), then refreshes it", () => {
    const r = router();
    const f = fakeWindow({ [NAV_DEPTH_KEY]: 2, [NAV_PREV_KEY]: "/circles/main" });
    finishFormAt(r, "/circles/main", f.win);
    expect(r.back).toHaveBeenCalledTimes(1);
    expect(r.replace).not.toHaveBeenCalled();
    f.location.href = "https://yukon3t.com/circles/main";
    f.popstate();
    f.advance(0);
    expect(r.refresh).toHaveBeenCalledTimes(1);
    // The fallback is cancelled once the step landed.
    f.advance(FINISH_BACK_FALLBACK_MS * 2);
    expect(r.replace).not.toHaveBeenCalled();
    expect(f.listeners.size).toBe(0);
  });

  it("fresh load / deep link (nothing behind): replaces the form with the main Circle", () => {
    const r = router();
    const f = fakeWindow({ [NAV_DEPTH_KEY]: 0 });
    finishFormAt(r, "/circles/main", f.win);
    expect(r.replace).toHaveBeenCalledWith("/circles/main");
    expect(r.back).not.toHaveBeenCalled();
  });

  it("opened from another page: replaces", () => {
    const r = router();
    const f = fakeWindow({ [NAV_DEPTH_KEY]: 1, [NAV_PREV_KEY]: "/circles" });
    finishFormAt(r, "/circles/main", f.win);
    expect(r.replace).toHaveBeenCalledWith("/circles/main");
    expect(r.back).not.toHaveBeenCalled();
  });

  it("a back step that never lands falls back to a replace", () => {
    const r = router();
    const f = fakeWindow({ [NAV_DEPTH_KEY]: 1, [NAV_PREV_KEY]: "/circles/main" });
    finishFormAt(r, "/circles/main", f.win);
    f.advance(FINISH_BACK_FALLBACK_MS);
    expect(r.replace).toHaveBeenCalledWith("/circles/main");
    expect(f.listeners.size).toBe(0);
    // A late popstate does nothing more.
    f.popstate();
    f.advance(10);
    expect(r.refresh).not.toHaveBeenCalled();
  });

  it("no replace when the page already moved without a popstate being seen", () => {
    const r = router();
    const f = fakeWindow({ [NAV_DEPTH_KEY]: 1, [NAV_PREV_KEY]: "/circles/main" });
    finishFormAt(r, "/circles/main", f.win);
    f.location.href = "https://yukon3t.com/circles/main";
    f.advance(FINISH_BACK_FALLBACK_MS);
    expect(r.replace).not.toHaveBeenCalled();
  });
});

/**
 * A whole tab's history, with nav-depth.ts installed on it the way the app does, a router that pushes / replaces /
 * goes back like Next's (each entry an object state), and the window finishFormAt reads. Used to check the history
 * stack every finishing call site leaves behind, for each way the page can have been reached.
 */
function tab(firstUrl: string, opts: { replaceDelayMs?: number } = {}) {
  const entries: Array<{ url: string; state: Record<string, unknown> }> = [];
  let index = -1;
  const listeners = new Set<() => void>();
  const timers: Array<{ fn: () => void; at: number; done: boolean; id: number }> = [];
  let now = 0;
  let nextId = 1;
  const history = {
    get state() {
      return entries[index]?.state ?? null;
    },
    pushState(data: unknown, _unused: string, url?: string | URL | null) {
      entries.splice(index + 1);
      entries.push({ url: String(url), state: data as Record<string, unknown> });
      index += 1;
    },
    replaceState(data: unknown, _unused: string, url?: string | URL | null) {
      entries[index] = { url: String(url ?? entries[index].url), state: data as Record<string, unknown> };
    },
  };
  installNavDepthTracking(history as never, () => entries[index]?.url ?? null);
  // The document load: one entry, which Next then stamps with a replace (depth 0, nothing behind it).
  entries.push({ url: firstUrl, state: {} });
  index = 0;
  history.replaceState({ __NA: true }, "", firstUrl);

  const win = {
    history,
    location: {
      get href() {
        return `https://yukon3t.com${entries[index].url}`;
      },
    },
    addEventListener: (type: string, fn: () => void) => {
      if (type === "popstate") listeners.add(fn);
    },
    removeEventListener: (type: string, fn: () => void) => {
      if (type === "popstate") listeners.delete(fn);
    },
    setTimeout: (fn: () => void, ms = 0) => {
      const id = nextId++;
      timers.push({ id, fn, at: now + ms, done: false });
      return id;
    },
    clearTimeout: (id: number) => {
      const t = timers.find((x) => x.id === id);
      if (t) t.done = true;
    },
  };
  const router = {
    push: (url: string) => history.pushState({ __NA: true }, "", url),
    // Next applies a navigation's history update when it commits, which can be later than the call (a fetch first).
    replace: vi.fn((url: string) => {
      if (opts.replaceDelayMs) {
        // A navigation the person starts meanwhile supersedes it (Next drops the pending one).
        const entryAt = entries[index];
        win.setTimeout(() => {
          if (entries[index] === entryAt) history.replaceState({ __NA: true }, "", url);
        }, opts.replaceDelayMs);
      }
      else history.replaceState({ __NA: true }, "", url);
    }),
    back: vi.fn(() => {
      if (index <= 0) return;
      index -= 1;
      win.setTimeout(() => [...listeners].forEach((fn) => fn()), 1);
    }),
    refresh: vi.fn(),
  };
  const settle = () => {
    for (let step = 0; step < FINISH_REPLACE_LAND_MS + FINISH_BACK_FALLBACK_MS * 2; step += 1) {
      now += 1;
      for (const t of timers) if (!t.done && t.at <= now) {
        t.done = true;
        t.fn();
      }
    }
  };
  /** The stack up to and including the current entry (what Back walks through). */
  const stack = () => entries.slice(0, index + 1).map((e) => e.url);
  /** Every entry, forward ones included (what Forward could still reach). */
  const all = () => entries.map((e) => e.url);
  const finish = (target: string, options?: FinishOptions) => {
    finishFormAt(router, target, win as never, options);
    settle();
  };
  /** Starts a finish without letting time pass (to interleave the person's own taps). */
  const start = (target: string, options?: FinishOptions) => finishFormAt(router, target, win as never, options);
  const tick = (ms: number) => {
    for (let step = 0; step < ms; step += 1) {
      now += 1;
      for (const t of timers) if (!t.done && t.at <= now) {
        t.done = true;
        t.fn();
      }
    }
  };
  const goBack = () => router.back();
  return { router, stack, all, finish, start, tick, settle, goBack };
}

describe("history stacks left by every finishing call site", () => {
  describe("deleteCircle of a sub-circle from its own page (finishedAt = main Circle)", () => {
    it("opened from the main Circle: [main, sub] -> [main], refreshed", () => {
      const t = tab("/circles");
      t.router.push("/circles/main");
      t.router.push("/circles/sub");
      t.finish("/circles/main");
      expect(t.stack()).toEqual(["/circles", "/circles/main"]);
      expect(t.router.refresh).toHaveBeenCalledTimes(1);
      expect(t.router.replace).not.toHaveBeenCalled();
    });
    it("deep link / reload with nothing behind: [sub] -> [main]", () => {
      const t = tab("/circles/sub");
      t.finish("/circles/main");
      expect(t.stack()).toEqual(["/circles/main"]);
    });
    it("opened from somewhere else (a notification): replaced, as the old redirect did", () => {
      const t = tab("/notifications");
      t.router.push("/circles/sub");
      t.finish("/circles/main");
      expect(t.stack()).toEqual(["/notifications", "/circles/main"]);
    });
  });

  describe("deleteCircle of a main Circle (finishedAt = /circles)", () => {
    it("opened from the list: [/circles, X] -> [/circles]", () => {
      const t = tab("/home");
      t.router.push("/circles");
      t.router.push("/circles/x");
      t.finish("/circles");
      expect(t.stack()).toEqual(["/home", "/circles"]);
    });
    it("from the admin page: replaced, as before", () => {
      const t = tab("/admin");
      t.router.push("/admin/circles");
      t.finish("/circles");
      expect(t.stack()).toEqual(["/admin", "/circles"]);
    });
  });

  describe("updateCollabPost (finishedAt = the Collab)", () => {
    it("opened from the Collab: [Collab, edit] -> [Collab]", () => {
      const t = tab("/collab");
      t.router.push("/collab/c1");
      t.router.push("/collab/c1/edit");
      t.finish("/collab/c1");
      expect(t.stack()).toEqual(["/collab", "/collab/c1"]);
    });
    it("after ?error= returns (a replace keeps where the edit page came from): still steps back", () => {
      const t = tab("/collab");
      t.router.push("/collab/c1");
      t.router.push("/collab/c1/edit");
      t.router.replace("/collab/c1/edit?error=invalid");
      t.router.replace("/collab/c1/edit?error=rate_limited");
      t.finish("/collab/c1");
      expect(t.stack()).toEqual(["/collab", "/collab/c1"]);
    });
    it("deep link / reload with nothing behind: [edit] -> [Collab]", () => {
      const t = tab("/collab/c1/edit");
      t.finish("/collab/c1");
      expect(t.stack()).toEqual(["/collab/c1"]);
    });
    it("a deep link that then got an ?error= return: still a replace", () => {
      const t = tab("/collab/c1/edit");
      t.router.replace("/collab/c1/edit?error=invalid");
      t.finish("/collab/c1");
      expect(t.stack()).toEqual(["/collab/c1"]);
    });
  });

  describe("deleteCollabPost (finishedAt = /collab)", () => {
    it("opened from the list: [/collab, X] -> [/collab]", () => {
      const t = tab("/home");
      t.router.push("/collab");
      t.router.push("/collab/c1");
      t.finish("/collab");
      expect(t.stack()).toEqual(["/home", "/collab"]);
    });
    it("opened from Home or a notification: replaced, as before", () => {
      const t = tab("/home");
      t.router.push("/collab/c1");
      t.finish("/collab");
      expect(t.stack()).toEqual(["/home", "/collab"]);
    });
    it("deep link with nothing behind: [X] -> [/collab]", () => {
      const t = tab("/collab/c1");
      t.finish("/collab");
      expect(t.stack()).toEqual(["/collab"]);
    });
    it("edited first, then deleted: [/collab, X, edit] -> [/collab, X] -> [/collab]", () => {
      const t = tab("/collab");
      t.router.push("/collab/c1");
      t.router.push("/collab/c1/edit");
      t.finish("/collab/c1");
      t.finish("/collab");
      expect(t.stack()).toEqual(["/collab"]);
    });
  });

  describe("leaving / declining a PRIVATE Circle, declining a Collab invite (client-only, same rule)", () => {
    it("Circle opened from the list: [/circles, X] -> [/circles]", () => {
      const t = tab("/circles");
      t.router.push("/circles/secret");
      t.finish("/circles");
      expect(t.stack()).toEqual(["/circles"]);
    });
    it("Circle opened from the invite notification: replaced, as before", () => {
      const t = tab("/notifications");
      t.router.push("/circles/secret");
      t.finish("/circles");
      expect(t.stack()).toEqual(["/notifications", "/circles"]);
    });
    it("Collab invite opened from the list: [/collab, X] -> [/collab]", () => {
      const t = tab("/collab");
      t.router.push("/collab/c1");
      t.finish("/collab");
      expect(t.stack()).toEqual(["/collab"]);
    });
  });

  describe("leaveGroup / deleteGroupChat from the group's thread (finishedAt = /messages)", () => {
    it("opened from the inbox: [/messages, group] -> [/messages], refreshed", () => {
      const t = tab("/home");
      t.router.push("/messages");
      t.router.push("/messages/g1");
      t.finish("/messages");
      expect(t.stack()).toEqual(["/home", "/messages"]);
      expect(t.router.refresh).toHaveBeenCalledTimes(1);
      expect(t.router.replace).not.toHaveBeenCalled();
    });
    it("the inbox reached with a query (a filter or tab) still counts as the inbox", () => {
      const t = tab("/messages?tab=groups");
      t.router.push("/messages/g1");
      t.finish("/messages");
      expect(t.stack()).toEqual(["/messages?tab=groups"]);
    });
    it("deep link / push tap with nothing behind: [group] -> [/messages]", () => {
      const t = tab("/messages/g1");
      t.finish("/messages");
      expect(t.stack()).toEqual(["/messages"]);
    });
    it("opened from a notification or Discover groups: replaced, as the old redirect did", () => {
      const t = tab("/notifications");
      t.router.push("/messages/g1");
      t.finish("/messages");
      expect(t.stack()).toEqual(["/notifications", "/messages"]);
      const d = tab("/messages");
      d.router.push("/messages/discover");
      d.router.push("/messages/g1");
      d.finish("/messages");
      expect(d.stack()).toEqual(["/messages", "/messages/discover", "/messages"]);
    });
    it("a site admin deleting from /admin/groups: replaced with /messages, as before", () => {
      const t = tab("/admin");
      t.router.push("/admin/groups");
      t.finish("/messages");
      expect(t.stack()).toEqual(["/admin", "/messages"]);
    });
  });

  it("why every call site holds a ref: a second answer for a sub-circle would step back past the main Circle", () => {
    const t = tab("/circles");
    t.router.push("/circles/main");
    t.router.push("/circles/sub");
    t.finish("/circles/main");
    // A second, unguarded answer: /circles/main's own entry was pushed from /circles, not from itself, so it
    // replaces in place. Harmless, but only because the rule compares origins; the components never call it twice.
    t.finish("/circles/main");
    expect(t.stack()).toEqual(["/circles", "/circles/main"]);
  });
});

/**
 * Hide chat (chat-options-menu.tsx) and delete channel (channel-settings-modal.tsx): replaceFirst. The finished page is
 * replaced first (in the caller's tick, as the old code did), and only once that replace landed does it step back over
 * the duplicate, so its URL is left nowhere in history, Back or Forward.
 */
describe("replaceFirst: Hide chat from its thread (target /messages)", () => {
  const hide = { replaceFirst: true } as const;

  it("opened from the inbox: [/messages, thread] -> [/messages]; the thread's URL is gone from every entry", () => {
    const t = tab("/home");
    t.router.push("/messages");
    t.router.push("/messages/c1");
    t.finish("/messages", hide);
    expect(t.stack()).toEqual(["/home", "/messages"]);
    // Forward can only reach the inbox copy the replace made, never the hidden chat.
    expect(t.all()).toEqual(["/home", "/messages", "/messages"]);
    expect(t.all()).not.toContain("/messages/c1");
    // The replace went first (a fresh navigation), then the step back, then a refresh of the inbox it landed on.
    expect(t.router.replace).toHaveBeenCalledWith("/messages");
    expect(t.router.replace.mock.invocationCallOrder[0]).toBeLessThan(t.router.back.mock.invocationCallOrder[0]);
    expect(t.router.back).toHaveBeenCalledTimes(1);
    expect(t.router.refresh).toHaveBeenCalledTimes(1);
  });

  it("the replace is dispatched synchronously, before any time passes (nothing of the action's re-render can show)", () => {
    const t = tab("/messages");
    t.router.push("/messages/c1");
    t.start("/messages", hide);
    expect(t.router.replace).toHaveBeenCalledWith("/messages");
    expect(t.router.back).not.toHaveBeenCalled();
  });

  it("a replace that takes a while to land (a fetch first): the step back waits for it", () => {
    const t = tab("/messages", { replaceDelayMs: 1200 });
    t.router.push("/messages/c1");
    t.start("/messages", hide);
    t.tick(1000);
    expect(t.router.back).not.toHaveBeenCalled();
    expect(t.stack()).toEqual(["/messages", "/messages/c1"]);
    t.settle();
    expect(t.stack()).toEqual(["/messages"]);
    expect(t.all()).not.toContain("/messages/c1");
  });

  it("a replace that never lands within the limit: no step back (the old [/messages, /messages] at worst)", () => {
    const t = tab("/messages", { replaceDelayMs: FINISH_REPLACE_LAND_MS + 500 });
    t.router.push("/messages/c1");
    t.finish("/messages", hide);
    expect(t.router.back).not.toHaveBeenCalled();
    t.settle();
    expect(t.stack()).toEqual(["/messages", "/messages"]);
  });

  it("the person pressed Back themselves before the replace landed: no second step", () => {
    const t = tab("/home", { replaceDelayMs: 300 });
    t.router.push("/messages");
    t.router.push("/messages/c1");
    t.start("/messages", hide);
    t.goBack();
    t.settle();
    expect(t.router.back).toHaveBeenCalledTimes(1);
  });

  it("the person opened another page before the replace landed: never stepped away from it", () => {
    const t = tab("/messages", { replaceDelayMs: 300 });
    t.router.push("/messages/c1");
    t.start("/messages", hide);
    t.tick(100);
    t.router.push("/messages/c2");
    t.settle();
    expect(t.router.back).not.toHaveBeenCalled();
    expect(t.stack()[t.stack().length - 1]).toBe("/messages/c2");
  });

  it("the inbox reached with a query still counts as the inbox", () => {
    const t = tab("/messages?tab=groups");
    t.router.push("/messages/c1");
    t.finish("/messages", hide);
    expect(t.stack()).toEqual(["/messages?tab=groups"]);
    expect(t.all()).not.toContain("/messages/c1");
  });

  it("deep link / push tap / reload with nothing behind: [thread] -> [/messages] (a replace, as before)", () => {
    const t = tab("/messages/c1");
    t.finish("/messages", hide);
    expect(t.stack()).toEqual(["/messages"]);
    expect(t.all()).toEqual(["/messages"]);
    expect(t.router.back).not.toHaveBeenCalled();
    expect(t.router.refresh).toHaveBeenCalledTimes(1);
  });

  it("opened from a profile's Message button or a notification: replaced, Back returns to that page", () => {
    const t = tab("/u/someone");
    t.router.push("/messages/c1");
    t.finish("/messages", hide);
    expect(t.stack()).toEqual(["/u/someone", "/messages"]);
    expect(t.all()).not.toContain("/messages/c1");
    const n = tab("/notifications");
    n.router.push("/messages/c1");
    n.finish("/messages", hide);
    expect(n.stack()).toEqual(["/notifications", "/messages"]);
  });

  it("a thread reached again through the PIN prompt's replaces keeps its origin: still steps back to the inbox", () => {
    // [/messages, thread] -> hidden_locked replaces the thread with the prompt -> unlocking replaces it with the thread.
    const t = tab("/messages");
    t.router.push("/messages/c1");
    t.router.replace("/messages/hidden?next=%2Fmessages%2Fc1");
    t.router.replace("/messages/c1");
    t.finish("/messages", hide);
    expect(t.stack()).toEqual(["/messages"]);
  });
});

describe("replaceFirst + exactQuery: delete channel (target = the Circle's bare URL)", () => {
  const del = { replaceFirst: true, exactQuery: true } as const;

  it("opened from the Circle's bare URL: [Circle, ?channel=b] -> [Circle]; the deleted channel's URL is gone", () => {
    const t = tab("/circles");
    t.router.push("/circles/club");
    t.router.push("/circles/club?channel=b");
    t.finish("/circles/club", del);
    expect(t.stack()).toEqual(["/circles", "/circles/club"]);
    expect(t.all().some((u) => u.includes("channel=b"))).toBe(false);
    expect(t.router.refresh).toHaveBeenCalledTimes(1);
  });

  it("opened from another channel: replaced, never a step back onto that other channel's view", () => {
    const t = tab("/circles/club");
    t.router.push("/circles/club?channel=a");
    t.router.push("/circles/club?channel=b");
    t.finish("/circles/club", del);
    expect(t.stack()).toEqual(["/circles/club", "/circles/club?channel=a", "/circles/club"]);
    expect(t.router.back).not.toHaveBeenCalled();
    expect(t.all().some((u) => u.includes("channel=b"))).toBe(false);
  });

  it("opened from the default channel named explicitly (?channel=general): replaced (a different URL)", () => {
    const t = tab("/circles/club?channel=general");
    t.router.push("/circles/club?channel=b");
    t.finish("/circles/club", del);
    expect(t.stack()).toEqual(["/circles/club?channel=general", "/circles/club"]);
  });

  it("deep link to the channel (a notification, nothing behind): [?channel=b] -> [Circle]", () => {
    const t = tab("/circles/club?channel=b");
    t.finish("/circles/club", del);
    expect(t.stack()).toEqual(["/circles/club"]);
  });

  it("deleting the channel shown at the bare URL itself (the default): a replace in place, no step", () => {
    const t = tab("/circles/club");
    t.router.push("/circles/club");
    t.finish("/circles/club", del);
    expect(t.router.back).not.toHaveBeenCalled();
    expect(t.stack()).toEqual(["/circles/club", "/circles/club"]);
  });

});
