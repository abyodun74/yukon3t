"use server";

import { revalidatePath } from "next/cache";
import { requireVerifiedUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { checkRateLimit, rateLimitRetryAfterMs } from "@/lib/rate-limit";
import { moderateImage } from "@/lib/moderation";
import { recomputeTrustScore } from "@/lib/trust";
import {
  createUploadUrl,
  isStorageConfigured,
  deleteOwnedObject,
  uploadBuffer,
  keyBelongsToOwner,
  createMultipartUpload,
  createSinglePartUpload,
  completeMultipartUpload as completeMultipart,
  abortMultipartUpload as abortMultipart,
  isAvatarBucketConfigured,
  createAvatarUploadUrl,
  avatarExtensionFor,
  AVATAR_MAX_BYTES,
  isPrivateKeyOwnedBy,
  deleteAvatarObject,
  copyAvatarObject,
  headAvatarObject,
  presignAvatarGet,
  publicUrlForKey,
  isChatUploadKind,
  isChatBucketConfigured,
  isChatKeyOwnedBy,
  createChatUploadUrl,
  createChatMultipartUpload,
  completeChatMultipartUpload,
  abortChatMultipartUpload,
  validateContentType,
} from "@/lib/storage";
import { chatMediaPrivateMode } from "@/lib/chat-media-flag";
import { deleteChatMediaIfUnreferenced } from "@/lib/chat-media-cleanup";
import {
  requestUploadBatchSchema,
  startMultipartSchema,
  startNativeVideoUploadSchema,
  multipartRefSchema,
  completeMultipartSchema,
  requestPrivateAvatarUploadSchema,
  confirmPrivateAvatarUploadSchema,
  imageFromUrlSchema,
} from "@/lib/validations";
import { randomUUID } from "node:crypto";
import { deleteStoredAvatar } from "@/lib/avatar-storage";
import { AVATAR_EXTENSIONS, AVATAR_THUMB_MAX_BYTES, twoSizeAvatar, type AvatarExtension } from "@/lib/avatar-url";
import { fetchRemoteImage } from "@/lib/fetch-remote-image";
import { findReferencedUrls, recordUploads } from "@/lib/upload-records";
import { WRITE_ONCE_UPLOAD_PROTOCOL } from "@/lib/write-once-upload";

/**
 * Several presigned URLs in ONE call. Next.js runs a browser's Server Action calls one at a time, so a post with
 * five photos (or a video plus its thumbnail) used to wait through five back-to-back round trips before the last
 * upload could even start; the client now coalesces the requests it makes together into this. Each item still costs
 * one unit of the same per-user upload limit and is validated exactly like requestUploadUrl.
 */
export async function requestUploadUrls(items: { kind: string; contentType: string }[], protocol?: string) {
  const user = await requireVerifiedUser();

  // A client bundle from before write-once uploads would PUT without the signed header (see write-once-upload.ts).
  if (protocol !== WRITE_ONCE_UPLOAD_PROTOCOL) {
    return { error: "stale_deployment" as const };
  }
  if (!isStorageConfigured()) {
    return { error: "not_configured" as const };
  }

  const parsed = requestUploadBatchSchema.safeParse(items);
  if (!parsed.success) {
    return { error: "invalid" as const };
  }

  // One charge for the whole batch: a batch that doesn't fit consumes nothing, so sending it again after the wait is
  // not charged twice (the loop this replaced charged item by item and kept what the refused batch had already used).
  if (parsed.data.length > 0 && !(await checkRateLimit("mediaUpload", user.id, { rate: parsed.data.length }))) {
    return { error: "rate_limited" as const, retryAfterMs: rateLimitRetryAfterMs("mediaUpload") };
  }

  const results = await Promise.all(
    parsed.data.map(async ({ kind, contentType }) => {
      try {
        // A private chat-bucket file: a key only, never a URL (Phase 2). Refused while the switch is off or the
        // bucket isn't configured, so nothing can be parked there before the owner turns it on.
        if (isChatUploadKind(kind)) {
          if (!chatUploadsAllowed()) return { error: "not_configured" as const };
          const ext = validateContentType(kind, contentType);
          if (!ext) return { error: "invalid" as const };
          const purpose = kind === "chat-thumb" ? "chat-thumb" : "chat";
          const { uploadUrl, key, headers } = await createChatUploadUrl({
            purpose,
            userId: user.id,
            contentType,
            ext,
            video: kind === "chat-video",
          });
          return { error: null, uploadUrl, key, headers };
        }
        const { uploadUrl, publicUrl, key, headers } = await createUploadUrl({ kind, contentType, userId: user.id });
        return { error: null, uploadUrl, publicUrl, key, headers };
      } catch {
        return { error: "invalid" as const };
      }
    }),
  );
  await recordUploads(
    // Chat-bucket keys are recorded too (bucket "chat"): only the chat sweep looks at those (src/lib/chat-upload-sweep.ts).
    results.flatMap((r, i) => (r.error === null && r.key ? [{ key: r.key, kind: parsed.data[i].kind }] : [])),
    user.id,
  );
  return { error: null, items: results };
}

/** Whether chat-bucket uploads may be minted at all: the switch isn't off and the bucket is configured. */
function chatUploadsAllowed() {
  return chatMediaPrivateMode() !== "off" && isChatBucketConfigured();
}

/** Starts a multipart video upload — see createMultipartUpload in storage.ts for why and how. */
export async function startMultipartUpload(formData: FormData) {
  const user = await requireVerifiedUser();

  if (!isStorageConfigured()) {
    return { error: "not_configured" as const };
  }
  if (!(await checkRateLimit("mediaUpload", user.id))) {
    return { error: "rate_limited" as const, retryAfterMs: rateLimitRetryAfterMs("mediaUpload") };
  }

  const parsed = startMultipartSchema.safeParse({
    kind: formData.get("kind"),
    contentType: formData.get("contentType"),
    size: formData.get("size"),
  });
  if (!parsed.success) {
    return { error: "invalid" as const };
  }

  try {
    if (isChatUploadKind(parsed.data.kind)) {
      // Only a chat video is ever multipart; the other chat kinds are single PUTs.
      if (parsed.data.kind !== "chat-video" || !chatUploadsAllowed()) return { error: "invalid" as const };
      const started = await createChatMultipartUpload({
        userId: user.id,
        contentType: parsed.data.contentType,
        sizeBytes: parsed.data.size,
      });
      await recordUploads([{ key: started.key, kind: "chat-video" }], user.id);
      return { error: null, ...started, publicUrl: null };
    }
    const started = await createMultipartUpload({
      kind: parsed.data.kind,
      contentType: parsed.data.contentType,
      userId: user.id,
      sizeBytes: parsed.data.size,
    });
    await recordUploads([{ key: started.key, kind: parsed.data.kind }], user.id);
    return { error: null, ...started };
  } catch {
    return { error: "invalid" as const };
  }
}

/**
 * The installed Android apps' native video uploader (post composer, native-video-picker.ts): a one-part multipart
 * upload, so the URL handed to native code stops working once completeMultipartUpload (partCount 1) has assembled
 * the file. See createSinglePartUpload in storage.ts for why this isn't a write-once single-PUT URL.
 */
export async function startNativeVideoUpload(formData: FormData) {
  const user = await requireVerifiedUser();

  if (!isStorageConfigured()) {
    return { error: "not_configured" as const };
  }
  if (!(await checkRateLimit("mediaUpload", user.id))) {
    return { error: "rate_limited" as const, retryAfterMs: rateLimitRetryAfterMs("mediaUpload") };
  }

  const parsed = startNativeVideoUploadSchema.safeParse({
    kind: formData.get("kind"),
    contentType: formData.get("contentType"),
    size: formData.get("size"),
  });
  if (!parsed.success) {
    return { error: "invalid" as const };
  }

  try {
    const started = await createSinglePartUpload({
      kind: parsed.data.kind,
      contentType: parsed.data.contentType,
      userId: user.id,
      sizeBytes: parsed.data.size,
    });
    await recordUploads([{ key: started.key, kind: parsed.data.kind }], user.id);
    return { error: null, ...started };
  } catch {
    return { error: "invalid" as const };
  }
}

/** Finishes a multipart upload after every part is in; the key must be the caller's own. */
export async function completeMultipartUpload(formData: FormData) {
  const user = await requireVerifiedUser();

  const parsed = completeMultipartSchema.safeParse({
    key: formData.get("key"),
    uploadId: formData.get("uploadId"),
    partCount: formData.get("partCount"),
  });
  if (!parsed.success || !keyBelongsToOwner(parsed.data.key, user.id)) {
    return { error: "invalid" as const };
  }

  try {
    if (parsed.data.key.startsWith("chat/")) {
      if (!isChatKeyOwnedBy(parsed.data.key, "chat", user.id)) return { error: "invalid" as const };
      await completeChatMultipartUpload(parsed.data);
      return { error: null };
    }
    await completeMultipart(parsed.data);
    return { error: null };
  } catch {
    return { error: "upload_failed" as const };
  }
}

/** Best-effort cleanup of a multipart upload the browser gave up on. */
export async function abortMultipartUpload(formData: FormData) {
  const user = await requireVerifiedUser();

  const parsed = multipartRefSchema.safeParse({ key: formData.get("key"), uploadId: formData.get("uploadId") });
  if (!parsed.success || !keyBelongsToOwner(parsed.data.key, user.id)) {
    return { error: "invalid" as const };
  }
  if (parsed.data.key.startsWith("chat/")) {
    if (!isChatKeyOwnedBy(parsed.data.key, "chat", user.id)) return { error: "invalid" as const };
    await abortChatMultipartUpload(parsed.data);
    return { error: null };
  }
  await abortMultipart(parsed.data);
  return { error: null };
}

// Kinds a composer may upload ahead of posting and then throw away (see discardUpload in upload-client.ts).
const DISCARDABLE_KINDS = new Set([
  "post-image",
  "post-video",
  "video-thumb",
  "muse-video",
  "message-image",
  "message-video",
  "comment-video",
  "story-image",
  "story-video",
  "announcement-image",
  "announcement-video",
]);

/**
 * Deletes media the caller uploaded ahead of posting and then removed from the composer. Only their own keys, only
 * post-style media kinds — never an avatar, cover or anything else.
 *
 * Never a file something in the database uses (findReferencedUrls: owner-checked columns only, so nobody else can
 * keep a file alive this way). The client already keeps every upload a createPost request may have used
 * (upload-pins.ts), but an attempt the client gave up on (its lease ran out) can still complete on the server, so this
 * is the backstop that keeps a live post's media. If the reference check fails, nothing is deleted: a leftover file is
 * harmless (the upload sweep tracks it), a missing one is not.
 */
export async function discardUploads(keys: string[]) {
  const user = await requireVerifiedUser();
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > 12) {
    return { error: "invalid" as const };
  }
  // Private chat-bucket keys (Phase 2): the same "your own, and no message uses it" rule, by key.
  const chatKeys = keys.filter(
    (k): k is string =>
      typeof k === "string" && k.length < 500 && (isChatKeyOwnedBy(k, "chat", user.id) || isChatKeyOwnedBy(k, "chat-thumb", user.id)),
  );
  if (chatKeys.length > 0) await deleteChatMediaIfUnreferenced(chatKeys);
  const owned = [
    ...new Set(
      keys.filter(
        (k): k is string =>
          typeof k === "string" &&
          k.length < 500 &&
          DISCARDABLE_KINDS.has(k.split("/")[0]) &&
          keyBelongsToOwner(k, user.id),
      ),
    ),
  ];
  if (owned.length === 0 || !isStorageConfigured()) return { error: null };
  let referenced: Set<string>;
  try {
    referenced = await findReferencedUrls(owned.map((k) => publicUrlForKey(k)));
  } catch (err) {
    console.error("[discardUploads] reference check failed, leaving files in place", err);
    return { error: null };
  }
  await Promise.all(
    owned.filter((k) => !referenced.has(publicUrlForKey(k))).map((k) => deleteOwnedObject(k, user.id)),
  );
  return { error: null };
}

/**
 * Fetches an image from a URL the user pasted in and re-hosts it in our own
 * bucket, so it goes through the exact same downstream path (verifyUploadedSize
 * + the image check in createPost) as a normal local upload — the only new
 * step is the SSRF-guarded fetch itself (see fetchRemoteImage).
 */
export async function addImageFromUrl(formData: FormData) {
  const user = await requireVerifiedUser();

  if (!isStorageConfigured()) {
    return { error: "not_configured" as const };
  }

  const allowed = await checkRateLimit("mediaUpload", user.id);
  if (!allowed) {
    return { error: "rate_limited" as const };
  }

  const parsed = imageFromUrlSchema.safeParse({ url: formData.get("url") });
  if (!parsed.success) {
    return { error: "invalid" as const };
  }

  const fetched = await fetchRemoteImage(parsed.data.url);
  if (!fetched.ok) {
    return { error: fetched.error };
  }

  const { publicUrl } = await uploadBuffer({
    kind: "post-image",
    contentType: fetched.contentType,
    userId: user.id,
    body: fetched.body,
  });

  return { error: null, publicUrl };
}

/** How long the moderation API gets to fetch a private avatar it is checking (same as view-once's). */
const AVATAR_MODERATION_URL_TTL_SECONDS = 300;

/**
 * Profile pictures (the only upload path; there is no public one): two presigned PUTs into the private avatar bucket,
 * one for the ~320px thumbnail and one for the ~1080px image (upload-client.ts uploadPrivateAvatar). Upload keys only
 * (`avatar-upload/…`): the served `avatar/…` keys are written by confirmPrivateAvatarUpload's server-side copy, so a
 * still-valid PUT URL can't swap the picture after it was moderated.
 */
export async function requestPrivateAvatarUpload(input: { contentType: string }) {
  const user = await requireVerifiedUser();

  if (!isAvatarBucketConfigured()) {
    return { error: "not_configured" as const };
  }
  for (let i = 0; i < 2; i++) {
    if (!(await checkRateLimit("mediaUpload", user.id))) {
      return { error: "rate_limited" as const };
    }
  }

  const parsed = requestPrivateAvatarUploadSchema.safeParse(input);
  if (!parsed.success || !avatarExtensionFor(parsed.data.contentType)) {
    return { error: "invalid" as const };
  }

  try {
    const [thumb, full] = await Promise.all([
      createAvatarUploadUrl({ userId: user.id, contentType: parsed.data.contentType }),
      createAvatarUploadUrl({ userId: user.id, contentType: parsed.data.contentType }),
    ]);
    return {
      error: null,
      thumbUploadUrl: thumb.uploadUrl,
      thumbKey: thumb.key,
      fullUploadUrl: full.uploadUrl,
      fullKey: full.key,
    };
  } catch {
    return { error: "invalid" as const };
  }
}

/**
 * Makes the two uploaded images the caller's profile picture. Each upload is copied to a served
 * key the browser was never given a URL for, checked there (real size, real type), then BOTH images are moderated
 * from those copies (a modified client could upload an innocent thumbnail and a different full image, so checking one
 * isn't enough). Anything refused is deleted. Saves the same-origin route form (`/api/avatar/<id>/<uuid>-t.<ext>`)
 * and deletes the previous picture's objects.
 */
export async function confirmPrivateAvatarUpload(input: { thumbKey: string; fullKey: string }) {
  const user = await requireVerifiedUser();

  if (!isAvatarBucketConfigured()) {
    return { error: "not_configured" as const };
  }

  const parsed = confirmPrivateAvatarUploadSchema.safeParse(input);
  if (
    !parsed.success ||
    parsed.data.thumbKey === parsed.data.fullKey ||
    !isPrivateKeyOwnedBy(parsed.data.thumbKey, "avatar-upload", user.id) ||
    !isPrivateKeyOwnedBy(parsed.data.fullKey, "avatar-upload", user.id)
  ) {
    return { error: "invalid" as const };
  }
  const { thumbKey: thumbUploadKey, fullKey: fullUploadKey } = parsed.data;
  const ext = thumbUploadKey.split(".").pop();
  if (!ext || ext !== fullUploadKey.split(".").pop() || !(AVATAR_EXTENSIONS as readonly string[]).includes(ext)) {
    await Promise.all([deleteAvatarObject(thumbUploadKey), deleteAvatarObject(fullUploadKey)]);
    return { error: "invalid" as const };
  }

  const served = twoSizeAvatar(user.id, randomUUID(), ext as AvatarExtension);
  const dropUploads = () => Promise.all([deleteAvatarObject(thumbUploadKey), deleteAvatarObject(fullUploadKey)]);
  const dropServed = () => Promise.all([deleteAvatarObject(served.thumbKey), deleteAvatarObject(served.fullKey)]);

  try {
    await Promise.all([
      copyAvatarObject(thumbUploadKey, served.thumbKey),
      copyAvatarObject(fullUploadKey, served.fullKey),
    ]);
  } catch (err) {
    console.error("[confirmPrivateAvatarUpload] copy failed", err);
    await Promise.all([dropUploads(), dropServed()]);
    return { error: "invalid" as const };
  }
  await dropUploads();

  let heads;
  try {
    heads = await Promise.all([headAvatarObject(served.thumbKey), headAvatarObject(served.fullKey)]);
  } catch (err) {
    console.error("[confirmPrivateAvatarUpload] head failed", err);
    await dropServed();
    return { error: "invalid" as const };
  }
  const [thumbHead, fullHead] = heads;
  const typeOk = (h: { contentType: string } | null) => !!h && avatarExtensionFor(h.contentType) === ext;
  if (!typeOk(thumbHead) || !typeOk(fullHead)) {
    await dropServed();
    return { error: "invalid" as const };
  }
  if (
    !thumbHead ||
    !fullHead ||
    thumbHead.size === 0 ||
    fullHead.size === 0 ||
    thumbHead.size > AVATAR_THUMB_MAX_BYTES ||
    fullHead.size > AVATAR_MAX_BYTES
  ) {
    await dropServed();
    return { error: "too_large" as const };
  }

  const [thumbMod, fullMod] = await Promise.all(
    [served.thumbKey, served.fullKey].map(async (key) =>
      moderateImage(await presignAvatarGet(key, { expiresIn: AVATAR_MODERATION_URL_TTL_SECONDS, cacheControl: "no-store" })),
    ),
  );
  if (!thumbMod.allowed || !fullMod.allowed) {
    await dropServed();
    return {
      error: "moderation" as const,
      categories: [...new Set([...thumbMod.flaggedCategories, ...fullMod.flaggedCategories])],
    };
  }

  const previousUrl = user.avatarUrl;
  await prisma.user.update({ where: { id: user.id }, data: { avatarUrl: served.routeUrl } });
  await deleteStoredAvatar(previousUrl, user.id);

  await recomputeTrustScore(user.id);
  revalidatePath("/settings");
  revalidatePath(`/u/${user.id}`);
  return { error: null, avatarUrl: served.routeUrl };
}
