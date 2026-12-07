"use client";

import { useSyncExternalStore } from "react";

/**
 * Chats hidden from this tab (chat-options-menu.tsx "Hide chat"), so the inbox can leave them out SYNCHRONOUSLY, in
 * the very render that shows a list, whatever that list's age. The inbox list is server-rendered; a copy of it made
 * before the hide (Next's back/forward cache, any client cache a future Next version adds) would otherwise list the
 * chat until a fresh copy arrives. Next 16 already throws those copies away when hideConversation revalidates (see
 * chat-options-menu.tsx); this is the second, independent layer, so the promise "nothing hidden is listed after
 * hiding" doesn't rest on one framework detail.
 *
 * Each entry is the server's clock reading taken after the hide was written (`hiddenAt`, from hideConversation). The
 * inbox page passes the server's clock reading taken BEFORE its query started (`listedAt`). A list with
 * listedAt < hiddenAt may predate the hide and is filtered; a list started after the hide is authoritative and shown
 * as is, so a chat unhidden later (here or on another device) comes back with the next fresh list, and someone else
 * signing in on this tab is never affected. Memory only: a reload starts empty and every list it shows is fresh.
 */

const hiddenAtById = new Map<string, number>();
let snapshot: ReadonlyMap<string, number> = new Map();
const listeners = new Set<() => void>();
const EMPTY: ReadonlyMap<string, number> = new Map();

function publish() {
  snapshot = new Map(hiddenAtById);
  for (const listener of listeners) listener();
}

/** Called right after hideConversation answered, before any navigation. */
export function markChatHidden(conversationId: string, hiddenAt: number): void {
  if (!conversationId || !Number.isFinite(hiddenAt)) return;
  hiddenAtById.set(conversationId, Math.max(hiddenAtById.get(conversationId) ?? 0, hiddenAt));
  publish();
}

/** Called once unhideConversation succeeded. */
export function forgetChatHidden(conversationId: string): void {
  if (!hiddenAtById.delete(conversationId)) return;
  publish();
}

/** Test helper: forget everything. */
export function resetJustHiddenChats(): void {
  hiddenAtById.clear();
  publish();
}

export function justHiddenChatsSnapshot(): ReadonlyMap<string, number> {
  return snapshot;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The inbox's view of this store (re-renders when a chat is hidden or unhidden). Empty on the server. */
export function useJustHiddenChats(): ReadonlyMap<string, number> {
  return useSyncExternalStore(subscribe, justHiddenChatsSnapshot, () => EMPTY);
}

/**
 * The inbox items to show: everything, except a chat hidden in this tab after this list was started. Without a
 * `listedAt` (the hidden area's own list, or a list of unknown age) nothing is filtered by time: the hidden area must
 * list hidden chats, so only the visible inbox passes it.
 */
export function withoutJustHidden<T extends { id: string }>(
  items: T[],
  listedAt: number | undefined,
  hidden: ReadonlyMap<string, number>,
): T[] {
  if (listedAt === undefined || hidden.size === 0) return items;
  const kept = items.filter((item) => {
    const at = hidden.get(item.id);
    return at === undefined || !(listedAt < at);
  });
  return kept.length === items.length ? items : kept;
}
