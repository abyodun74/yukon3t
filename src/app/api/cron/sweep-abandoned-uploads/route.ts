import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cron-auth";
import {
  isStorageConfigured,
  deleteObject,
  publicObjectStatus,
  publicUrlForKey,
  isChatBucketConfigured,
  chatObjectStatus,
  deleteChatObject,
} from "@/lib/storage";
import { sweepAbandonedUploads } from "@/lib/upload-records";
import { sweepAbandonedChatUploads } from "@/lib/chat-upload-sweep";
import { deleteBrandedCopies } from "@/lib/branded-video-cleanup";

export const maxDuration = 120;

// Uploads younger than this are never touched — far longer than any real "pick a file, then post it" gap (and than
// the multi-hour window a huge video can spend uploading), so a post still being written is never at risk.
const DEFAULT_MIN_AGE_HOURS = 48;
const LIMIT_PER_RUN = 200;

/**
 * Triggered hourly (Netlify Scheduled Function). Deletes uploads that were handed out but that nothing ever
 * referenced — see src/lib/upload-records.ts for the safeguards. It only LOGS what it would delete until
 * UPLOAD_SWEEP_DELETE=1 is set on the deploy, so its findings can be reviewed before it removes anything. A dry run
 * still HEADs each unreferenced file and marks the checked records (checkedAt) so it moves on to newer ones; it never
 * deletes a stored file and only forgets records that are in use, as before. The private chat bucket's records
 * (bucket "chat") get the same sweep by key, answered under `chat`, dry run unless UPLOAD_SWEEP_CHAT_DELETE=1.
 */
export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!isStorageConfigured()) {
    return NextResponse.json({ skipped: "not_configured" });
  }

  const hours = Number(process.env.UPLOAD_SWEEP_MIN_AGE_HOURS ?? DEFAULT_MIN_AGE_HOURS);
  const minAgeMs = Math.max(24, Number.isFinite(hours) ? hours : DEFAULT_MIN_AGE_HOURS) * 60 * 60 * 1000;
  const result = await sweepAbandonedUploads({
    dryRun: process.env.UPLOAD_SWEEP_DELETE !== "1",
    minAgeMs,
    limit: LIMIT_PER_RUN,
    publicBaseUrl: process.env.R2_PUBLIC_URL,
    // A swept file takes its branded copy (if one was ever made) with it.
    deleteObject: async (key) => {
      const deleted = await deleteObject(key);
      if (deleted) await deleteBrandedCopies([publicUrlForKey(key)]);
      return deleted;
    },
    objectStatus: publicObjectStatus,
  });
  if (result.unreferenced > 0 || result.aborted) console.log("[upload-sweep]", JSON.stringify(result));

  // The private chat bucket's abandoned uploads (src/lib/chat-upload-sweep.ts): its own delete switch, dry run until
  // UPLOAD_SWEEP_CHAT_DELETE=1 is set; skipped while the bucket isn't configured.
  const chat = isChatBucketConfigured()
    ? await sweepAbandonedChatUploads({
        dryRun: process.env.UPLOAD_SWEEP_CHAT_DELETE !== "1",
        minAgeMs,
        limit: LIMIT_PER_RUN,
        deleteObject: deleteChatObject,
        objectStatus: chatObjectStatus,
      })
    : null;
  if (chat && (chat.unreferenced > 0 || chat.aborted)) console.log("[upload-sweep:chat]", JSON.stringify(chat));
  return NextResponse.json({ ...result, chat });
}
