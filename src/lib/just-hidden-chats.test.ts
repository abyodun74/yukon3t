import { beforeEach, describe, expect, it } from "vitest";
import {
  forgetChatHidden,
  justHiddenChatsSnapshot,
  markChatHidden,
  resetJustHiddenChats,
  withoutJustHidden,
} from "./just-hidden-chats";

const items = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("withoutJustHidden (the inbox list's synchronous filter)", () => {
  it("leaves a chat hidden after the list was started out of that list", () => {
    const hidden = new Map([["b", 2_000]]);
    expect(withoutJustHidden(items, 1_000, hidden).map((i) => i.id)).toEqual(["a", "c"]);
  });

  it("a list started at or after the hide is authoritative: shown as the server sent it", () => {
    const hidden = new Map([["b", 2_000]]);
    // The server already left the chat out of such a list; one that still has it was unhidden since (here or on another
    // device), so it must come back.
    expect(withoutJustHidden(items, 2_000, hidden)).toBe(items);
    expect(withoutJustHidden(items, 9_000, hidden)).toBe(items);
  });

  it("without listedAt (the hidden area's own list) nothing is ever left out", () => {
    expect(withoutJustHidden(items, undefined, new Map([["b", 2_000]]))).toBe(items);
  });

  it("nothing hidden: the same array (no re-render churn)", () => {
    expect(withoutJustHidden(items, 1_000, new Map())).toBe(items);
    expect(withoutJustHidden(items, 1_000, new Map([["zzz", 5_000]]))).toBe(items);
  });
});

describe("the in-tab store", () => {
  beforeEach(() => resetJustHiddenChats());

  it("a hide is visible to the next render at once (set before any navigation)", () => {
    markChatHidden("b", 2_000);
    expect(withoutJustHidden(items, 1_000, justHiddenChatsSnapshot()).map((i) => i.id)).toEqual(["a", "c"]);
  });

  it("a new snapshot object per change (useSyncExternalStore re-renders), the same one otherwise", () => {
    const before = justHiddenChatsSnapshot();
    markChatHidden("b", 2_000);
    const after = justHiddenChatsSnapshot();
    expect(after).not.toBe(before);
    expect(justHiddenChatsSnapshot()).toBe(after);
  });

  it("hidden twice keeps the later moment; unhide forgets it", () => {
    markChatHidden("b", 2_000);
    markChatHidden("b", 1_500);
    expect(justHiddenChatsSnapshot().get("b")).toBe(2_000);
    markChatHidden("b", 3_000);
    expect(justHiddenChatsSnapshot().get("b")).toBe(3_000);
    forgetChatHidden("b");
    expect(withoutJustHidden(items, 1_000, justHiddenChatsSnapshot())).toBe(items);
  });

  it("ignores junk", () => {
    markChatHidden("", 2_000);
    markChatHidden("b", Number.NaN);
    expect(justHiddenChatsSnapshot().size).toBe(0);
  });
});
