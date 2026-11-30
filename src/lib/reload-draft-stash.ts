/**
 * Typed-but-unsent text carried across a "New version available" reload
 * (stale-build-client.ts), so the reload never costs anyone what they were
 * writing. Only fields that opt in with `data-reload-draft="<key>"` are kept
 * (the post composer, the comment composer); `data-reload-draft="kept"`
 * marks a field whose component already saves its own draft (the chat
 * composer, message-draft-storage.ts), which needs nothing from here. Any
 * other field with text is "unpreserved": the banner asks before reloading
 * over it, and a call never reloads over it.
 *
 * Rules (pure below, storage after):
 * - sessionStorage only (this tab, gone when it closes), one record, written
 *   right before the reload and never sent anywhere.
 * - A field opts in only while everything the user entered in that composer
 *   is certain to be visibly put back on the reloaded page without extra
 *   taps: the composer is always mounted there, and nothing but its text
 *   (no background, music, audience, reply target, hidden-chat lock...) was
 *   chosen. Otherwise it leaves the attribute off and counts as unpreserved.
 * - Bound to the signed-in user and to the page it was typed on (path and
 *   query, so a Circle channel is the same channel). Restored
 *   only for that same user on that same path; a different user (or a
 *   signed-out page) drops the whole record.
 * - Expires after RELOAD_DRAFT_TTL_MS. Each entry is handed back once, to the
 *   composer with the same key, and removed as it is.
 * - Never a sensitive field: a password, a one-time / verification code, a
 *   payment field, whatever its key says (isSensitiveField). Cleared on
 *   sign-out (sign-out-client.ts).
 */

export const RELOAD_DRAFT_STASH_KEY = "yukon3t:reload-drafts";
export const RELOAD_DRAFT_TTL_MS = 10 * 60_000;
/** Longest text kept per field: the post composer's own cap. Longer text is "unpreserved" instead of cut. */
export const RELOAD_DRAFT_MAX_CHARS = 50_000;
/** The page a draft belongs to: path plus query string. */
export function reloadDraftPath(location: Pick<Location, "pathname" | "search">): string {
  return `${location.pathname}${location.search}`;
}

/** A field whose own component keeps its draft across a reload. */
export const RELOAD_DRAFT_KEPT = "kept";

export type ReloadDraftStash = {
  v: 1;
  userId: string;
  path: string;
  at: number;
  entries: Record<string, string>;
};

/** What a field looks like to isSensitiveField: plain strings, so the rule is testable without a DOM. */
export type FieldTraits = {
  tag: "input" | "textarea" | "contenteditable";
  type?: string;
  autocomplete?: string;
  name?: string;
  inputMode?: string;
};

const SENSITIVE_AUTOCOMPLETE = /(password|one-time-code|cc-|card|security-code)/i;
const SENSITIVE_NAME = /(password|passcode|pin|otp|one.?time|verification|verify|code|cvc|cvv|card|iban|secret|passphrase)/i;

/** A field whose text is never written to storage, whatever data-reload-draft says. */
export function isSensitiveField(field: FieldTraits): boolean {
  if (field.tag === "input" && field.type?.toLowerCase() === "password") return true;
  if (field.autocomplete && SENSITIVE_AUTOCOMPLETE.test(field.autocomplete)) return true;
  if (field.name && SENSITIVE_NAME.test(field.name)) return true;
  // A numeric keypad field is a code or a PIN far more often than prose.
  if (field.inputMode?.toLowerCase() === "numeric") return true;
  return false;
}

/** Whether `key` is a usable stash key (not "kept", short, no control characters). */
export function isStashKey(key: string | null | undefined): key is string {
  return typeof key === "string" && key !== "" && key !== RELOAD_DRAFT_KEPT && key.length <= 200 && !/[\u0000-\u001f]/.test(key);
}

export type FieldVerdict = "kept" | "stash" | "unpreserved";

/** How a field with text in it fares across a reload. */
export function fieldVerdict(draftKey: string | null | undefined, field: FieldTraits, text: string): FieldVerdict {
  if (isSensitiveField(field)) return "unpreserved";
  if (draftKey === RELOAD_DRAFT_KEPT) return "kept";
  if (!isStashKey(draftKey)) return "unpreserved";
  return text.length <= RELOAD_DRAFT_MAX_CHARS ? "stash" : "unpreserved";
}

export function buildStash(userId: string, path: string, entries: Record<string, string>, now: number): ReloadDraftStash | null {
  const kept: Record<string, string> = {};
  for (const [key, text] of Object.entries(entries)) {
    if (isStashKey(key) && text.trim() !== "" && text.length <= RELOAD_DRAFT_MAX_CHARS) kept[key] = text;
  }
  if (!userId || Object.keys(kept).length === 0) return null;
  return { v: 1, userId, path, at: now, entries: kept };
}

export function parseStash(raw: string | null): ReloadDraftStash | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<ReloadDraftStash>;
    if (value.v !== 1 || typeof value.userId !== "string" || typeof value.path !== "string") return null;
    if (typeof value.at !== "number" || !value.entries || typeof value.entries !== "object") return null;
    const entries: Record<string, string> = {};
    for (const [key, text] of Object.entries(value.entries)) {
      if (isStashKey(key) && typeof text === "string" && text !== "") entries[key] = text;
    }
    return { v: 1, userId: value.userId, path: value.path, at: value.at, entries };
  } catch {
    return null;
  }
}

/**
 * Whether the record can still be used by this reader at all. False means
 * "throw the whole record away": expired, another user's, or nobody signed in.
 */
export function stashUsableBy(stash: ReloadDraftStash, userId: string | null, now: number): boolean {
  if (!userId || stash.userId !== userId) return false;
  const age = now - stash.at;
  return age >= 0 && age <= RELOAD_DRAFT_TTL_MS;
}

/**
 * The text for `key` (once), and what is left of the record afterwards (null
 * when nothing is left or the record had to be dropped).
 */
export function takeFromStash(
  stash: ReloadDraftStash | null,
  { userId, key, path, now }: { userId: string | null; key: string; path: string; now: number },
): { text: string | null; rest: ReloadDraftStash | null } {
  if (!stash) return { text: null, rest: null };
  if (!stashUsableBy(stash, userId, now)) return { text: null, rest: null };
  if (stash.path !== path || !Object.hasOwn(stash.entries, key)) return { text: null, rest: stash };
  const text = stash.entries[key];
  const entries = { ...stash.entries };
  delete entries[key];
  return { text, rest: Object.keys(entries).length > 0 ? { ...stash, entries } : null };
}

// ---- storage (browser only; every access may throw in a private window) ----

function readRaw(): string | null {
  try {
    return sessionStorage.getItem(RELOAD_DRAFT_STASH_KEY);
  } catch {
    return null;
  }
}

function writeStash(stash: ReloadDraftStash | null): boolean {
  try {
    if (stash) sessionStorage.setItem(RELOAD_DRAFT_STASH_KEY, JSON.stringify(stash));
    else sessionStorage.removeItem(RELOAD_DRAFT_STASH_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Writes the record for a reload about to happen. False when it couldn't be stored (then don't reload over it). */
export function saveReloadDrafts(userId: string | null, path: string, entries: Record<string, string>): boolean {
  if (Object.keys(entries).length === 0) return true;
  if (!userId) return false;
  const stash = buildStash(userId, path, entries, Date.now());
  return stash ? writeStash(stash) : true;
}

/** Removes the record (sign-out, or a different user signed in on this tab). */
export function clearReloadDrafts(): void {
  writeStash(null);
}

// The signed-in user, set once by the layout (StaleUpdateBanner). Composers that mount before it learn it through
// whenOwnerKnown. `undefined` = not known yet; `null` = nobody signed in.
let owner: string | null | undefined;
const waiters = new Set<() => void>();
let expiryTimer: ReturnType<typeof setTimeout> | undefined;

/** Deletes the record the moment it expires (or right away if it already has), so it never outlives its 10 minutes. */
function scheduleExpiry() {
  clearTimeout(expiryTimer);
  const stash = parseStash(readRaw());
  if (!stash) return;
  const left = stash.at + RELOAD_DRAFT_TTL_MS - Date.now();
  if (left <= 0) {
    clearReloadDrafts();
    return;
  }
  expiryTimer = setTimeout(() => {
    const current = parseStash(readRaw());
    if (current && Date.now() - current.at >= RELOAD_DRAFT_TTL_MS) clearReloadDrafts();
  }, left);
}

/** The signed-in user drafts are stashed for (null when nobody is, or not known yet: then nothing is stashed). */
export function reloadDraftOwner(): string | null {
  return owner ?? null;
}

export function setReloadDraftOwner(userId: string | null): void {
  owner = userId;
  const raw = readRaw();
  const stash = parseStash(raw);
  if (raw !== null && (!stash || !stashUsableBy(stash, userId, Date.now()))) clearReloadDrafts();
  for (const waiter of [...waiters]) waiter();
  waiters.clear();
  scheduleExpiry();
}

/**
 * Hands the stashed text for `key` on this path to `apply`, at most once, as
 * soon as the signed-in user is known. Returns a cancel function.
 */
export function restoreReloadDraft(key: string, apply: (text: string) => void): () => void {
  let cancelled = false;
  const run = () => {
    if (cancelled) return;
    const path = typeof location === "undefined" ? "" : reloadDraftPath(location);
    const { text, rest } = takeFromStash(parseStash(readRaw()), { userId: owner ?? null, key, path, now: Date.now() });
    if (text === null && rest === null) {
      // Nothing usable left at all (or it was dropped): make sure no stale record lingers.
      if (readRaw() !== null) clearReloadDrafts();
      return;
    }
    if (text !== null) {
      writeStash(rest);
      apply(text);
    }
  };
  if (owner !== undefined) run();
  else waiters.add(run);
  return () => {
    cancelled = true;
    waiters.delete(run);
  };
}
