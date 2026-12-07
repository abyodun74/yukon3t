import { isSafeObjectKey } from "@/lib/chat-media-resolve";

/**
 * Pure rules for the Phase 4 back-fill of existing chat media into the private chat bucket (CLAUDE.md "Private chat
 * media"; the script is scripts/migrate-chat-media-private.ts). Nothing here touches storage or the database, so
 * selection, key derivation and the verify/idempotence rules are unit-tested (chat-media-backfill.test.ts).
 *
 * A back-filled object is written to `legacy/<its public key>` in the chat bucket: deterministic, so a re-run (or a
 * forwarded copy of the same file in another chat) maps to the same destination, and a half-done run is simply resumed.
 * Public originals are never touched here (deleting them is Phase 5, a separate approval).
 */

export const LEGACY_KEY_PREFIX = "legacy/";
/** CopyObject's single-request ceiling (5 GiB); the app's own cap is 2 GB, so anything bigger is suspect and skipped. */
export const MAX_COPY_BYTES = 5 * 1024 ** 3;

export type BackfillChatType = "direct" | "group" | "collab" | "secret";

export type BackfillRow = {
  id: string;
  viewOnce: boolean;
  mediaType: string;
  mediaStorage: string | null;
  mediaUrl: string | null;
  mediaThumbnailUrl: string | null;
};

/** Whether a row is one the back-fill considers at all (the same filter the script's query uses). */
export function isBackfillCandidate(row: Pick<BackfillRow, "viewOnce" | "mediaType" | "mediaStorage" | "mediaUrl">): boolean {
  if (row.viewOnce) return false;
  if (row.mediaType !== "IMAGE" && row.mediaType !== "VIDEO" && row.mediaType !== "AUDIO") return false;
  // PRIVATE is already done; PUBLIC_REF (shared Muse/Post/Story file) and EXTERNAL (Giphy) are excluded by design.
  if (row.mediaStorage !== null && row.mediaStorage !== "PUBLIC_LEGACY") return false;
  return row.mediaUrl !== null && row.mediaUrl !== "";
}

/** 1:1 / group / Collab / secret, from the conversation's facts (secret = a 1:1 where both members opted in). */
export function classifyChat(c: { isGroup: boolean; hasCollabPost: boolean; memberE2ee: (Date | null)[] }): BackfillChatType {
  if (c.hasCollabPost) return "collab";
  if (c.isGroup) return "group";
  if (c.memberE2ee.length === 2 && c.memberE2ee.every((d) => d !== null)) return "secret";
  return "direct";
}

export function legacyChatKey(publicKey: string): string {
  return `${LEGACY_KEY_PREFIX}${publicKey}`;
}

export type SkipReason =
  | "not_candidate"
  | "url_unparseable" // not an absolute URL at all
  | "foreign_url" // a URL that isn't our public bucket (older host, ...): nothing to copy, row left as is
  | "key_underivable" // ours, but the key is empty or unsafe (path tricks, control characters)
  | "thumb_unparseable"
  | "thumb_foreign_url"
  | "thumb_key_underivable";

export type ObjectPlan = { url: string; sourceKey: string; destKey: string };
export type RowPlan = { ok: true; main: ObjectPlan; thumb: ObjectPlan | null } | { ok: false; reason: SkipReason };

function planObject(url: string, publicKeyFromUrl: (url: string) => string | null): ObjectPlan | "unparseable" | "foreign" | "underivable" {
  try {
    new URL(url);
  } catch {
    return "unparseable";
  }
  const key = publicKeyFromUrl(url);
  if (key === null) return "foreign";
  if (!isSafeObjectKey(key)) return "underivable";
  return { url, sourceKey: key, destKey: legacyChatKey(key) };
}

/**
 * What to copy for one candidate row: its main file, and for a video its frame when it has one. All or nothing: a row
 * whose frame can't be planned is skipped whole (the route needs `mediaThumbnailKey` for the poster, so a half-moved row
 * would lose its frame). `publicKeyFromUrl` is storage.ts keyFromPublicUrl (needs R2_PUBLIC_URL).
 */
export function planRow(row: BackfillRow, publicKeyFromUrl: (url: string) => string | null): RowPlan {
  if (!isBackfillCandidate(row)) return { ok: false, reason: "not_candidate" };
  const main = planObject(row.mediaUrl!, publicKeyFromUrl);
  if (main === "unparseable") return { ok: false, reason: "url_unparseable" };
  if (main === "foreign") return { ok: false, reason: "foreign_url" };
  if (main === "underivable") return { ok: false, reason: "key_underivable" };
  let thumb: ObjectPlan | null = null;
  if (row.mediaType === "VIDEO" && row.mediaThumbnailUrl) {
    const t = planObject(row.mediaThumbnailUrl, publicKeyFromUrl);
    if (t === "unparseable") return { ok: false, reason: "thumb_unparseable" };
    if (t === "foreign") return { ok: false, reason: "thumb_foreign_url" };
    if (t === "underivable") return { ok: false, reason: "thumb_key_underivable" };
    thumb = t;
  }
  return { ok: true, main, thumb };
}

export type ObjectHead = { size: number; contentType: string } | null;

/** The copy is accepted only when it exists, is non-empty, has the source's size and carries a content type. */
export function verifyCopy(source: ObjectHead, copy: ObjectHead): { ok: true } | { ok: false; reason: string } {
  if (!source) return { ok: false, reason: "source_missing" };
  if (source.size <= 0) return { ok: false, reason: "source_empty" };
  if (source.size > MAX_COPY_BYTES) return { ok: false, reason: "source_too_large" };
  if (!copy) return { ok: false, reason: "copy_missing" };
  if (copy.size !== source.size) return { ok: false, reason: "size_mismatch" };
  if (!copy.contentType) return { ok: false, reason: "copy_no_content_type" };
  return { ok: true };
}

/** Idempotence: a destination that already exists with the source's size is treated as copied (no second copy). */
export function alreadyCopied(source: ObjectHead, dest: ObjectHead): boolean {
  return Boolean(source && dest && source.size > 0 && dest.size === source.size);
}

/**
 * The row update: only for a row that is STILL unconverted (mediaStorage null/PUBLIC_LEGACY) and still has the same
 * URLs the copies were made from, in one UPDATE statement (atomic; a row changed meanwhile, or already PRIVATE, matches
 * nothing). mediaUrl / mediaThumbnailUrl are NOT cleared (rollback = set mediaStorage back; Phase 5 clears them).
 */
export function rowUpdate(id: string, p: Extract<RowPlan, { ok: true }>, mainContentType: string) {
  return {
    where: {
      id,
      viewOnce: false,
      OR: [{ mediaStorage: null }, { mediaStorage: "PUBLIC_LEGACY" as const }],
      mediaUrl: p.main.url,
      ...(p.thumb ? { mediaThumbnailUrl: p.thumb.url } : {}),
    },
    data: {
      mediaStorage: "PRIVATE" as const,
      mediaKey: p.main.destKey,
      mediaThumbnailKey: p.thumb ? p.thumb.destKey : null,
      mediaContentType: mainContentType,
    },
  };
}

/** Seconds for `objects` at `perSecond` objects/s plus the bytes at `mbPerSecond` (a rough planning figure only). */
export function estimateSeconds(objects: number, bytes: number, perSecond: number, mbPerSecond: number): number {
  return Math.ceil(objects / Math.max(perSecond, 0.1) + bytes / (Math.max(mbPerSecond, 0.1) * 1024 * 1024));
}

export function formatDuration(seconds: number): string {
  if (seconds < 90) return `${seconds}s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}

/** The execute gate: both the flag and the env var, nothing else enables writes. */
export function applyEnabled(argv: string[], env: Record<string, string | undefined>): boolean {
  return argv.includes("--apply") && env.CHAT_MEDIA_BACKFILL_APPLY === "1";
}

/**
 * The paging loop of the script, pure: reads pages of `batch` rows after the last id until a short or empty page, so
 * every candidate is visited once (a page of exactly `batch` rows always triggers one more read). `onPage` may stop
 * early by returning false.
 */
export async function scanPages<T extends { id: string }>(
  readPage: (cursor: string | undefined, take: number) => Promise<T[]>,
  batch: number,
  onPage: (rows: T[]) => Promise<boolean | void>,
  startCursor?: string,
): Promise<{ pages: number; rows: number }> {
  let cursor = startCursor;
  let pages = 0;
  let rows = 0;
  for (;;) {
    const page = await readPage(cursor, batch);
    if (page.length === 0) break;
    pages += 1;
    rows += page.length;
    cursor = page[page.length - 1].id;
    if ((await onPage(page)) === false) break;
    if (page.length < batch) break;
  }
  return { pages, rows };
}
