// Phase 4 of private chat media (CLAUDE.md "Private chat media"): copies existing chat photos, videos, video frames and
// voice notes from the PUBLIC bucket (R2_BUCKET_NAME) into the private chat bucket (R2_CHAT_BUCKET_NAME) under
// `legacy/<public key>`, then switches the message row to mediaStorage PRIVATE with mediaKey / mediaThumbnailKey /
// mediaContentType. Rows covered: mediaStorage NULL or PUBLIC_LEGACY, not view-once, IMAGE / VIDEO / AUDIO, in 1:1,
// group, Collab and secret chats. Never touched: PUBLIC_REF (shared Muse/Post/Story files), EXTERNAL / GIFs, rows
// already PRIVATE. THE PUBLIC ORIGINALS ARE NEVER DELETED OR MODIFIED (that is Phase 5, a separate approval), and
// mediaUrl / mediaThumbnailUrl are left in place, so rollback = set mediaStorage back to PUBLIC_LEGACY.
//
// DRY RUN IS THE DEFAULT and writes nothing: no R2 writes, no database writes (its queries run in READ ONLY
// transactions). It reports counts by chat type and media kind, bytes, rows whose URLs are unparseable, foreign or
// unreachable, and a time estimate.
//
// Execute needs BOTH the flag and the environment variable:
//   CHAT_MEDIA_BACKFILL_APPLY=1 npx tsx scripts/migrate-chat-media-private.ts --apply [--limit 50] [--batch 50] [--since <messageId>]
// Rows are processed in id order, --batch per page, at most --limit rows attempted per run (default 50 with --apply),
// --since resumes after a message id (the last id is printed). Safe to re-run: PRIVATE rows are skipped, an existing
// same-size destination object is reused, and a failure leaves the row PUBLIC_LEGACY/NULL (it is retried next run).
// Needs the PRODUCTION env (DATABASE_URL, R2_*, R2_PUBLIC_URL, R2_CHAT_BUCKET_NAME for execute); values already set in
// the shell win over .env. It never reads QA_DATABASE_URL. Prints ids, counts, reasons and the database HOST only:
// never credentials, bucket names or URLs.
import "dotenv/config";
import { appendFileSync } from "node:fs";
import { prisma, type TransactionClient } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import {
  copyPublicObjectToChat,
  headChatObject,
  headPublicObject,
  isChatBucketConfigured,
  isStorageConfigured,
  keyFromPublicUrl,
} from "@/lib/storage";
import {
  alreadyCopied,
  applyEnabled,
  classifyChat,
  scanPages,
  estimateSeconds,
  formatBytes,
  formatDuration,
  planRow,
  rowUpdate,
  verifyCopy,
  type BackfillChatType,
  type ObjectHead,
  type ObjectPlan,
  type RowPlan,
} from "@/lib/chat-media-backfill";

const OBJECTS_PER_SECOND = 5; // planning figure for the estimate (execute is sequential per row, a few in parallel)
const MB_PER_SECOND = 20;

function argValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function posInt(raw: string | undefined, fallback: number, max: number) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback;
}

const errorText = (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : "unknown error");

const ROW_SELECT = {
  id: true,
  viewOnce: true,
  mediaType: true,
  mediaStorage: true,
  mediaUrl: true,
  mediaThumbnailUrl: true,
  conversation: {
    select: { isGroup: true, collabBoardPost: { select: { id: true } }, members: { select: { e2eeEnabledAt: true } } },
  },
} as const;

const CANDIDATE_WHERE: Prisma.MessageWhereInput = {
  viewOnce: false,
  mediaType: { in: ["IMAGE", "VIDEO", "AUDIO"] },
  OR: [{ mediaStorage: null }, { mediaStorage: "PUBLIC_LEGACY" }],
  mediaUrl: { not: null },
};

type Row = {
  id: string;
  viewOnce: boolean;
  mediaType: string;
  mediaStorage: string | null;
  mediaUrl: string | null;
  mediaThumbnailUrl: string | null;
  conversation: { isGroup: boolean; collabBoardPost: { id: string } | null; members: { e2eeEnabledAt: Date | null }[] };
};

async function readPage(apply: boolean, cursor: string | undefined, take: number): Promise<Row[]> {
  const run = (db: TransactionClient): Promise<Row[]> =>
    db.message.findMany({
      where: { ...CANDIDATE_WHERE, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: "asc" },
      take,
      select: ROW_SELECT,
    });
  if (apply) return run(prisma);
  // Dry run: the database itself refuses any write in this transaction.
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return run(tx);
  });
}

function chatTypeOf(row: Row): BackfillChatType {
  return classifyChat({
    isGroup: row.conversation.isGroup,
    hasCollabPost: row.conversation.collabBoardPost !== null,
    memberE2ee: row.conversation.members.map((m) => m.e2eeEnabledAt),
  });
}

// ---- small helpers ----

// First few DISTINCT storage errors (name, HTTP status, message with the key/URL parts removed), for the report.
const errorSamples = new Map<string, number>();
function describeError(err: unknown): string {
  const e = err as { name?: unknown; message?: unknown; $metadata?: { httpStatusCode?: unknown } } | null;
  const name = typeof e?.name === "string" ? e.name : "Error";
  const status = e?.$metadata?.httpStatusCode ?? "no-http-status";
  const msg = (typeof e?.message === "string" ? e.message : "").replace(/https?:\/\/\S+/g, "<url>").replace(/\s+/g, " ").slice(0, 120);
  return `${name} (HTTP ${status})${msg ? `: ${msg}` : ""}`;
}
function noteStorageError(err: unknown) {
  const d = describeError(err);
  errorSamples.set(d, (errorSamples.get(d) ?? 0) + 1);
}

const headCache = new Map<string, ObjectHead | "error">();
async function headSource(key: string): Promise<ObjectHead | "error"> {
  if (headCache.has(key)) return headCache.get(key)!;
  let result: ObjectHead | "error";
  try {
    result = await headPublicObject(key);
  } catch (err) {
    result = "error";
    noteStorageError(err);
  }
  headCache.set(key, result);
  return result;
}

async function headDest(key: string): Promise<ObjectHead | "error"> {
  try {
    const h = await headChatObject(key);
    return h ? { size: h.size, contentType: h.contentType } : null;
  } catch {
    return "error";
  }
}

async function inPool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

function bump(map: Map<string, number>, key: string, by = 1) {
  map.set(key, (map.get(key) ?? 0) + by);
}

function printTable(title: string, map: Map<string, number>) {
  console.log(`\n${title}`);
  for (const [k, v] of [...map.entries()].sort()) console.log(`  ${k.padEnd(28)} ${v}`);
}

// ---- execute: one row ----

type RowOutcome = { status: "converted" | "already_private" | "failed"; reason?: string };

async function convertObject(o: ObjectPlan): Promise<{ ok: true; contentType: string; copied: boolean } | { ok: false; reason: string }> {
  const source = await headSource(o.sourceKey);
  if (source === "error") return { ok: false, reason: "source_head_error" };
  if (source === null) return { ok: false, reason: "source_missing" };
  const existing = await headDest(o.destKey);
  if (existing === "error") return { ok: false, reason: "dest_head_error" };
  let copied = false;
  if (!alreadyCopied(source, existing)) {
    const pre = verifyCopy(source, source); // size/empty/too-large checks on the source before spending a copy
    if (!pre.ok) return { ok: false, reason: pre.reason };
    try {
      await copyPublicObjectToChat(o.sourceKey, o.destKey);
    } catch (err) {
      return { ok: false, reason: `copy_failed (${errorText(err)})` };
    }
    copied = true;
  }
  const dest = await headDest(o.destKey);
  if (dest === "error") return { ok: false, reason: "verify_head_error" };
  const verdict = verifyCopy(source, dest);
  if (!verdict.ok) return { ok: false, reason: verdict.reason };
  return { ok: true, contentType: (dest as NonNullable<ObjectHead>).contentType || source.contentType, copied };
}

async function convertRow(row: Row, plan: Extract<RowPlan, { ok: true }>, mapFile: string): Promise<RowOutcome & { bytes?: number }> {
  const main = await convertObject(plan.main);
  if (!main.ok) return { status: "failed", reason: `main:${main.reason}` };
  if (plan.thumb) {
    const thumb = await convertObject(plan.thumb);
    if (!thumb.ok) return { status: "failed", reason: `thumb:${thumb.reason}` };
  }
  // One UPDATE statement: matches only a row that is still unconverted with the same URLs (idempotent, race-safe).
  const { where, data } = rowUpdate(row.id, plan, main.contentType);
  const res = await prisma.message.updateMany({ where, data });
  if (res.count === 0) return { status: "already_private", reason: "row_changed_or_converted" };
  appendFileSync(
    mapFile,
    JSON.stringify({ id: row.id, mediaUrl: plan.main.url, mediaThumbnailUrl: plan.thumb?.url ?? null, mediaKey: plan.main.destKey, mediaThumbnailKey: plan.thumb?.destKey ?? null, at: new Date().toISOString() }) + "\n",
  );
  return { status: "converted" };
}

// Dry-run startup check: HEAD one public object that must exist (the newest Post image) so a bad bucket name,
// credentials or R2_PUBLIC_URL shows up as ONE clear line instead of every object looking "unreachable". Read only.
async function selfTest() {
  const name = process.env.R2_BUCKET_NAME ?? "";
  console.log(`Self-test: R2_BUCKET_NAME ${name ? `set (length ${name.length}, starts "${name.slice(0, 3)}")` : "NOT set"}; R2_PUBLIC_URL ${process.env.R2_PUBLIC_URL ? "set" : "NOT set"}.`);
  const posts = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return tx.post.findMany({ where: { mediaType: "IMAGE" }, orderBy: { createdAt: "desc" }, take: 5, select: { mediaUrls: true } });
  });
  const key = posts.flatMap((p) => p.mediaUrls).map((u) => keyFromPublicUrl(u)).find((k): k is string => Boolean(k));
  if (!key) {
    console.log("Self-test: no recent Post image under R2_PUBLIC_URL found to check.");
    return;
  }
  try {
    const h = await headPublicObject(key);
    console.log(h ? `Self-test: HEAD of a known-good public object OK (${h.size} bytes).` : "Self-test: FAILED, a known-good public object answered 404 (wrong R2_BUCKET_NAME or R2_PUBLIC_URL?).");
  } catch (err) {
    console.log(`Self-test: FAILED with ${describeError(err)}`);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const apply = applyEnabled(argv, process.env);
  if (argv.includes("--apply") && !apply) {
    throw new Error("Refusing --apply: it also needs CHAT_MEDIA_BACKFILL_APPLY=1 in the environment. Nothing was changed.");
  }
  const batch = posInt(argValue(argv, "--batch"), 50, 200);
  const limit = posInt(argValue(argv, "--limit"), apply ? 50 : Infinity, 1_000_000);
  const mapFile = argValue(argv, "--map") ?? "./chat-media-migration-map.jsonl";
  const cursor = argValue(argv, "--since");

  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL must be set.");
  if (!isStorageConfigured()) throw new Error("R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET_NAME / R2_PUBLIC_URL must be set.");
  const chatConfigured = isChatBucketConfigured();
  if (apply && !chatConfigured) throw new Error("R2_CHAT_BUCKET_NAME must be set for --apply.");
  let host = "unknown";
  try {
    host = new URL(process.env.DATABASE_URL).host;
  } catch {
    /* keep "unknown" */
  }
  console.log(`${apply ? "EXECUTE" : "DRY RUN (writes nothing)"} against database host ${host}. Chat bucket ${chatConfigured ? "configured" : "NOT configured (destination checks skipped)"}.`);

  if (!apply) await selfTest();
  const byChatKind = new Map<string, number>();
  const skipReasons = new Map<string, number>();
  const outcomes = new Map<string, number>();
  const failures: { id: string; reason: string }[] = [];
  const seenObjects = new Map<string, { size: number; reachable: boolean; copied: boolean; notFound: boolean }>();
  let rowsSeen = 0;
  let attempted = 0;
  let totalBytes = 0;
  let lastId: string | undefined = cursor;

  const scanStats = await scanPages((c, take) => readPage(apply, c, take), batch, async (page) => {
    const planned: { row: Row; plan: Extract<RowPlan, { ok: true }> }[] = [];
    for (const row of page) {
      rowsSeen += 1;
      const plan = planRow(row, keyFromPublicUrl);
      if (!plan.ok) {
        bump(skipReasons, plan.reason);
        continue;
      }
      planned.push({ row, plan });
    }

    if (!apply) {
      // Reads only: HEAD the public source (and the destination when the chat bucket is configured).
      const objs = planned.flatMap(({ plan }) => [plan.main, ...(plan.thumb ? [plan.thumb] : [])]).filter((o) => !seenObjects.has(o.sourceKey));
      await inPool(objs, 8, async (o) => {
        const h = await headSource(o.sourceKey);
        const reachable = h !== "error" && h !== null;
        const size = reachable ? (h as NonNullable<ObjectHead>).size : 0;
        let copied = false;
        if (reachable && chatConfigured) {
          const d = await headDest(o.destKey);
          copied = d !== "error" && alreadyCopied(h as ObjectHead, d);
        }
        seenObjects.set(o.sourceKey, { size, reachable, copied, notFound: h === null });
        if (reachable) totalBytes += size;
      });
      for (const { row, plan } of planned) {
        const all = [plan.main, ...(plan.thumb ? [plan.thumb] : [])];
        const seen = all.map((o) => seenObjects.get(o.sourceKey));
        if (seen.some((o) => o?.notFound)) bump(skipReasons, "object_not_found");
        else if (seen.some((o) => !o?.reachable)) bump(skipReasons, "storage_error");
        else bump(byChatKind, `${chatTypeOf(row)} / ${row.mediaType}`);
      }
    } else {
      for (const { row, plan } of planned) {
        if (attempted >= limit) return false;
        attempted += 1;
        let outcome: RowOutcome;
        try {
          outcome = await convertRow(row, plan, mapFile);
        } catch (err) {
          outcome = { status: "failed", reason: errorText(err) };
        }
        bump(outcomes, outcome.status);
        if (outcome.status === "failed") failures.push({ id: row.id, reason: outcome.reason ?? "unknown" });
        else if (outcome.status === "converted") bump(byChatKind, `${chatTypeOf(row)} / ${row.mediaType}`);
        lastId = row.id;
      }
      console.log(`  page done: ${attempted} attempted so far, last id ${lastId}`);
      if (attempted >= limit) return false;
    }
    return true;
  }, cursor);

  if (!apply) {
    const distinct = [...seenObjects.values()];
    const reachable = distinct.filter((o) => o.reachable);
    const toCopy = reachable.filter((o) => !o.copied);
    const toCopyBytes = toCopy.reduce((n, o) => n + o.size, 0);
    console.log(`\nPages read: ${scanStats.pages} (batch ${batch}).`);
    console.log(`Candidate rows scanned (NULL / PUBLIC_LEGACY, IMAGE/VIDEO/AUDIO, not view-once): ${rowsSeen}`);
    printTable("Rows that would be converted, by chat type / media kind (all objects reachable):", byChatKind);
    printTable("Rows that would be left alone, by reason:", skipReasons);
    if (errorSamples.size) {
      console.log("\nFirst distinct storage errors (count):");
      for (const [d, n] of [...errorSamples.entries()].slice(0, 3)) console.log(`  ${n} x ${d}`);
    }
    console.log(
      `\nDistinct public objects referenced: ${distinct.length} (${distinct.length - reachable.length} unreachable or missing)` +
        `\nTotal size of reachable objects: ${formatBytes(totalBytes)}` +
        (chatConfigured
          ? `\nAlready in the chat bucket: ${reachable.length - toCopy.length}; still to copy: ${toCopy.length} (${formatBytes(toCopyBytes)})`
          : "\n(chat bucket not configured here: 'still to copy' not computed; assume all of the above)") +
        `\nRough time estimate for execute: ${formatDuration(estimateSeconds(toCopy.length || reachable.length, toCopy.length ? toCopyBytes : totalBytes, OBJECTS_PER_SECOND, MB_PER_SECOND))} (${OBJECTS_PER_SECOND} objects/s, ${MB_PER_SECOND} MB/s planning figures)`,
    );
    console.log("\nDry run complete: nothing was written. Execute: CHAT_MEDIA_BACKFILL_APPLY=1 npx tsx scripts/migrate-chat-media-private.ts --apply --limit 50");
    return;
  }

  printTable("Outcomes:", outcomes);
  printTable("Converted, by chat type / media kind:", byChatKind);
  if (failures.length) {
    console.log("\nFailed (rows stay as they were; retried next run):");
    for (const f of failures) console.log(`  ${f.id}: ${f.reason}`);
  }
  console.log(`\nDone. Last message id processed: ${lastId ?? "(none)"}. Public originals were not touched. Map appended to ${mapFile}.`);
}

main()
  .catch((err) => {
    console.error(errorText(err));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
