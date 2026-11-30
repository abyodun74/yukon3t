import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RELOAD_DRAFT_KEPT,
  RELOAD_DRAFT_MAX_CHARS,
  RELOAD_DRAFT_STASH_KEY,
  RELOAD_DRAFT_TTL_MS,
  buildStash,
  clearReloadDrafts,
  fieldVerdict,
  isSensitiveField,
  parseStash,
  reloadDraftPath,
  restoreReloadDraft,
  saveReloadDrafts,
  setReloadDraftOwner,
  takeFromStash,
} from "./reload-draft-stash";

const textarea = { tag: "textarea" as const };

describe("which fields are kept across a reload", () => {
  it("never keeps a sensitive field, whatever its draft key", () => {
    expect(isSensitiveField({ tag: "input", type: "password" })).toBe(true);
    expect(isSensitiveField({ tag: "input", type: "text", autocomplete: "one-time-code" })).toBe(true);
    expect(isSensitiveField({ tag: "input", type: "text", autocomplete: "cc-number" })).toBe(true);
    expect(isSensitiveField({ tag: "input", type: "text", autocomplete: "new-password" })).toBe(true);
    expect(isSensitiveField({ tag: "input", type: "text", name: "deviceCode" })).toBe(true);
    expect(isSensitiveField({ tag: "input", type: "text", name: "pin" })).toBe(true);
    expect(isSensitiveField({ tag: "input", type: "text", inputMode: "numeric" })).toBe(true);
    expect(fieldVerdict("post::", { tag: "input", type: "password" }, "hunter2")).toBe("unpreserved");
    expect(fieldVerdict(RELOAD_DRAFT_KEPT, { tag: "input", type: "text", autocomplete: "one-time-code" }, "123456")).toBe(
      "unpreserved",
    );
  });

  it("keeps opted-in composer text, trusts a composer that saves its own, and calls everything else unpreserved", () => {
    expect(isSensitiveField({ tag: "textarea", name: "content" })).toBe(false);
    expect(fieldVerdict("post::", { ...textarea, name: "content" }, "hello")).toBe("stash");
    expect(fieldVerdict(RELOAD_DRAFT_KEPT, textarea, "hello")).toBe("kept");
    expect(fieldVerdict(null, textarea, "hello")).toBe("unpreserved");
    expect(fieldVerdict("", textarea, "hello")).toBe("unpreserved");
    expect(fieldVerdict("post::", textarea, "x".repeat(RELOAD_DRAFT_MAX_CHARS + 1))).toBe("unpreserved");
  });
});

describe("the stash record", () => {
  const now = 10_000_000;

  it("holds only non-empty text for valid keys, for a signed-in user", () => {
    expect(buildStash("u1", "/home", { "post::": "hi", "comment:p:": "  ", kept: "x" }, now)).toEqual({
      v: 1,
      userId: "u1",
      path: "/home",
      at: now,
      entries: { "post::": "hi" },
    });
    expect(buildStash("", "/home", { "post::": "hi" }, now)).toBeNull();
    expect(buildStash("u1", "/home", {}, now)).toBeNull();
  });

  it("hands each entry back once, to the same user on the same path, before it expires", () => {
    const stash = buildStash("u1", "/home", { "post::": "draft", "comment:p1:": "reply" }, now);
    const first = takeFromStash(stash, { userId: "u1", key: "post::", path: "/home", now: now + 1 });
    expect(first.text).toBe("draft");
    expect(first.rest?.entries).toEqual({ "comment:p1:": "reply" });
    // Used once.
    expect(takeFromStash(first.rest, { userId: "u1", key: "post::", path: "/home", now: now + 2 }).text).toBeNull();
    const second = takeFromStash(first.rest, { userId: "u1", key: "comment:p1:", path: "/home", now: now + 3 });
    expect(second).toEqual({ text: "reply", rest: null });
  });

  it("never gives one user's text to another, and drops the whole record when that happens", () => {
    const stash = buildStash("u1", "/home", { "post::": "draft" }, now);
    expect(takeFromStash(stash, { userId: "u2", key: "post::", path: "/home", now })).toEqual({ text: null, rest: null });
    expect(takeFromStash(stash, { userId: null, key: "post::", path: "/home", now })).toEqual({ text: null, rest: null });
  });

  it("drops the record once it has expired", () => {
    const stash = buildStash("u1", "/home", { "post::": "draft" }, now);
    expect(takeFromStash(stash, { userId: "u1", key: "post::", path: "/home", now: now + RELOAD_DRAFT_TTL_MS + 1 })).toEqual(
      { text: null, rest: null },
    );
  });

  it("puts text back only into the composer it came from, on the page it was typed on", () => {
    const stash = buildStash("u1", "/home", { "post::": "draft" }, now);
    expect(takeFromStash(stash, { userId: "u1", key: "comment:p1:", path: "/home", now }).text).toBeNull();
    const elsewhere = takeFromStash(stash, { userId: "u1", key: "post::", path: "/u/me", now });
    expect(elsewhere.text).toBeNull();
    expect(elsewhere.rest).toEqual(stash);
  });

  it("rejects malformed records", () => {
    expect(parseStash("nope")).toBeNull();
    expect(parseStash(JSON.stringify({ v: 1, userId: "u", path: "/", at: "x", entries: {} }))).toBeNull();
    expect(parseStash(JSON.stringify({ v: 1, userId: "u", path: "/", at: 1, entries: { kept: "x", "a:b": 4 } }))?.entries).toEqual(
      {},
    );
  });
});

describe("storage round trip", () => {
  let map: Map<string, string>;
  beforeEach(() => {
    map = new Map();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    });
    vi.stubGlobal("location", { pathname: "/home", search: "" });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("restores into the right composer once the signed-in user is known, then forgets it", () => {
    setReloadDraftOwner("u1");
    expect(saveReloadDrafts("u1", "/home", { "post::": "draft" })).toBe(true);
    const applied: string[] = [];
    restoreReloadDraft("post::", (text) => applied.push(text));
    restoreReloadDraft("post::", (text) => applied.push(text));
    expect(applied).toEqual(["draft"]);
    expect(map.has(RELOAD_DRAFT_STASH_KEY)).toBe(false);
  });

  it("waits for the owner when a composer mounts first (a fresh page)", async () => {
    vi.resetModules();
    const fresh = await import("./reload-draft-stash");
    fresh.saveReloadDrafts("u1", "/home", { "post::": "draft" });
    const applied: string[] = [];
    fresh.restoreReloadDraft("post::", (text) => applied.push(text));
    expect(applied).toEqual([]);
    fresh.setReloadDraftOwner("u1");
    expect(applied).toEqual(["draft"]);
  });

  it("never restores for a different user, and drops that user's record", () => {
    saveReloadDrafts("u1", "/home", { "post::": "draft" });
    const applied: string[] = [];
    setReloadDraftOwner("u2");
    restoreReloadDraft("post::", (text) => applied.push(text));
    expect(applied).toEqual([]);
    expect(map.has(RELOAD_DRAFT_STASH_KEY)).toBe(false);
  });

  it("deletes the record the moment it expires, not only when it is next read", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    saveReloadDrafts("u1", "/home", { "post::": "never restored" });
    setReloadDraftOwner("u1");
    expect(map.has(RELOAD_DRAFT_STASH_KEY)).toBe(true);
    vi.advanceTimersByTime(RELOAD_DRAFT_TTL_MS - 1);
    expect(map.has(RELOAD_DRAFT_STASH_KEY)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(map.has(RELOAD_DRAFT_STASH_KEY)).toBe(false);
    vi.useRealTimers();
  });

  it("deletes an already expired record as soon as a page loads", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    saveReloadDrafts("u1", "/home", { "post::": "old" });
    vi.setSystemTime(1_000_000 + RELOAD_DRAFT_TTL_MS + 5);
    setReloadDraftOwner("u1");
    expect(map.has(RELOAD_DRAFT_STASH_KEY)).toBe(false);
    vi.useRealTimers();
  });

  it("keys the page by path and query string", () => {
    expect(reloadDraftPath({ pathname: "/circles/x", search: "?channel=a" })).toBe("/circles/x?channel=a");
  });

  it("refuses to stash anything without a signed-in user, and clears on sign-out", () => {
    expect(saveReloadDrafts(null, "/home", { "post::": "draft" })).toBe(false);
    expect(saveReloadDrafts(null, "/home", {})).toBe(true);
    saveReloadDrafts("u1", "/home", { "post::": "draft" });
    clearReloadDrafts();
    expect(map.has(RELOAD_DRAFT_STASH_KEY)).toBe(false);
  });
});
