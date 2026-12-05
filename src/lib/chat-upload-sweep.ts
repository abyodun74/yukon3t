import { prisma } from "@/lib/prisma";
import { mapLimit, safeStatus, wouldTrip, type ObjectStatus, type SweepResult } from "@/lib/upload-records";
import { CHAT_SOURCE_PREFIX } from "@/lib/video-convert";

// The abandoned-upload sweep for the PRIVATE chat bucket (CLAUDE.md "Private chat media", Phase 3). A chat upload
// that never became a message (the app was closed between upload and send, a send that never arrived) has no URL and
// no row pointing at it, so nothing else would ever remove it. Every chat key handed out by the presign (and the
// chat multipart start) is recorded as an UploadRecord with bucket "chat"; this sweep looks only at those, with the
// same safeguards as the public sweep (src/lib/upload-records.ts):
//  - dry-run unless explicitly turned on (its own switch, UPLOAD_SWEEP_CHAT_DELETE=1, separate from the public one),
//  - the same 48h+ grace period and per-run cap (the cron passes them),
//  - an exact reference check by KEY: Message.mediaKey / Message.mediaThumbnailKey, plus a MOV conversion still
//    working on the key (VideoConversion `r2-chat:<key>`),
//  - a self-test of that check (the newest key of each checked column must come back referenced, else no file is
//    deleted: `reference_check_failed`),
//  - "missing" believed only once storage showed it can see a file that should exist (`storage_unverified`),
//  - the original tripwire (wouldTrip): 20+ examined and 50%+ unreferenced blocks every file deletion,
//  - a dry run marks what it checked (checkedAt) so it moves on; it never deletes a file.
// Deleting goes through storage.ts deleteChatObject (which forgets the record once R2 confirmed).

export type ChatSweepOptions = {
  dryRun: boolean;
  minAgeMs: number;
  limit: number;
  /** Deletes a chat-bucket object; true only when storage confirmed. */
  deleteObject: (key: string) => Promise<boolean>;
  /** HEADs a chat-bucket object. */
  objectStatus: (key: string) => Promise<ObjectStatus>;
};

/** Which of `keys` any message (or a conversion in progress) references. Throws on a database error. */
export async function findReferencedChatKeys(keys: readonly string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const list = [...new Set(keys)];
  const [messages, conversions] = await Promise.all([
    prisma.message.findMany({
      where: { OR: [{ mediaKey: { in: list } }, { mediaThumbnailKey: { in: list } }] },
      select: { mediaKey: true, mediaThumbnailKey: true },
    }),
    prisma.videoConversion.findMany({
      where: { sourceUrl: { in: list.map((k) => `${CHAT_SOURCE_PREFIX}${k}`) } },
      select: { sourceUrl: true },
    }),
  ]);
  const wanted = new Set(list);
  const found = new Set<string>();
  for (const m of messages) {
    for (const k of [m.mediaKey, m.mediaThumbnailKey]) if (k && wanted.has(k)) found.add(k);
  }
  for (const c of conversions) {
    const k = c.sourceUrl.slice(CHAT_SOURCE_PREFIX.length);
    if (wanted.has(k)) found.add(k);
  }
  return found;
}

/** Keys the database certainly uses right now: the newest chat-bucket key of each checked column. */
export async function chatReferenceControls(): Promise<string[]> {
  try {
    const newest = { orderBy: { createdAt: "desc" as const } };
    const [main, thumb] = await Promise.all([
      prisma.message.findFirst({ where: { mediaKey: { startsWith: "chat/" } }, ...newest, select: { mediaKey: true } }),
      prisma.message.findFirst({
        where: { mediaThumbnailKey: { startsWith: "chat-thumb/" } },
        ...newest,
        select: { mediaThumbnailKey: true },
      }),
    ]);
    return [main?.mediaKey, thumb?.mediaThumbnailKey].filter((k): k is string => Boolean(k));
  } catch (err) {
    console.error("[upload-sweep:chat] couldn't look up control keys", err);
    return [];
  }
}

/** A key as it may appear in logs: its prefix and file name, never the uploader's id. */
export function redactChatKey(key: string): string {
  const parts = key.split("/");
  return parts.length === 3 ? `${parts[0]}/…/${parts[2]}` : "…";
}

export async function sweepAbandonedChatUploads(opts: ChatSweepOptions): Promise<SweepResult> {
  const result: SweepResult = {
    mode: opts.dryRun ? "dry_run" : "delete",
    examined: 0,
    referenced: 0,
    unreferenced: 0,
    existing: 0,
    missing: 0,
    unknown: 0,
    referenceCheck: "skipped",
    marked: 0,
    deleted: 0,
    cleared: 0,
    sample: [],
  };

  const candidates = await prisma.uploadRecord.findMany({
    where: {
      bucket: "chat",
      createdAt: { lt: new Date(Date.now() - opts.minAgeMs) },
      ...(opts.dryRun ? { checkedAt: null } : {}),
    },
    orderBy: { createdAt: "asc" },
    take: opts.limit,
  });
  result.examined = candidates.length;
  if (candidates.length === 0) return result;

  const controls = await chatReferenceControls();
  let referencedKeys: Set<string>;
  try {
    referencedKeys = await findReferencedChatKeys([...candidates.map((c) => c.key), ...controls]);
  } catch (err) {
    // Nothing can be told apart: no record is touched, no file deleted.
    console.error("[upload-sweep:chat] reference check failed — nothing done this run", err);
    return { ...result, referenceCheck: "failed", aborted: "reference_check_failed" };
  }
  result.referenceCheck =
    controls.length === 0 ? "no_controls" : controls.every((k) => referencedKeys.has(k)) ? "ok" : "failed";
  const referenced = candidates.filter((c) => referencedKeys.has(c.key));
  const orphans = candidates.filter((c) => !referencedKeys.has(c.key));
  result.referenced = referenced.length;
  result.unreferenced = orphans.length;

  // In use: forget the record (the object stays), dry run or not.
  if (referenced.length > 0) {
    await prisma.uploadRecord.deleteMany({ where: { id: { in: referenced.map((c) => c.id) } } });
  }
  if (orphans.length === 0) return result;
  if (result.referenceCheck !== "ok") {
    console.error(
      `[upload-sweep:chat] reference check self-test: ${result.referenceCheck} (${controls.length} control key(s)) — no file will be deleted this run`,
    );
    result.aborted = "reference_check_failed";
  }

  const statuses = await mapLimit(orphans, 10, (o) => safeStatus(opts.objectStatus, o.key));
  const existing = orphans.filter((_, i) => statuses[i] === "exists");
  let missing = orphans.filter((_, i) => statuses[i] === "missing");
  let unknown = orphans.filter((_, i) => statuses[i] === "error");

  if (missing.length > 0 && existing.length === 0) {
    const controlKeys = [...referenced.slice(0, 3).map((r) => r.key), ...controls];
    let verified = false;
    for (const key of [...new Set(controlKeys)]) {
      if ((await safeStatus(opts.objectStatus, key)) === "exists") {
        verified = true;
        break;
      }
    }
    if (!verified) {
      console.error(
        `[upload-sweep:chat] storage answered "not found" for ${missing.length} upload(s) but couldn't show any file that should exist — treating them as unknown`,
      );
      unknown = [...unknown, ...missing];
      missing = [];
      result.aborted ??= "storage_unverified";
    }
  }
  result.existing = existing.length;
  result.missing = missing.length;
  result.unknown = unknown.length;
  result.sample = [...existing, ...missing, ...unknown].slice(0, 5).map((o) => redactChatKey(o.key));

  const tripped = wouldTrip(result);
  if (tripped) {
    console.error(
      `[upload-sweep:chat] tripwire: ${orphans.length}/${candidates.length} candidates look unreferenced (${existing.length} existing, ${unknown.length} uncheckable) — ${
        opts.dryRun ? "a delete run would refuse to delete any file" : "refusing to delete any file"
      }`,
    );
    result.aborted ??= "tripwire";
  }

  if (opts.dryRun) {
    const checked = [...existing, ...missing];
    if (checked.length > 0) {
      const { count } = await prisma.uploadRecord.updateMany({
        where: { id: { in: checked.map((o) => o.id) } },
        data: { checkedAt: new Date() },
      });
      result.marked = count;
    }
    return result;
  }

  if (!tripped && result.referenceCheck === "ok") {
    for (const orphan of existing) {
      if (await opts.deleteObject(orphan.key)) {
        await prisma.uploadRecord.deleteMany({ where: { id: orphan.id } }).catch(() => {});
        result.deleted += 1;
      }
    }
  }
  if (missing.length > 0) {
    const { count } = await prisma.uploadRecord.deleteMany({ where: { id: { in: missing.map((o) => o.id) } } });
    result.cleared = count;
  }
  return result;
}
