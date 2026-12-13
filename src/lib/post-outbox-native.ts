// Hands a queued outbox item to the native background uploader (background-upload-native.ts) and reads its results back.
// The engine (post-outbox.ts) decides WHEN (the NativeUploader interface); this file decides HOW: which token covers the
// item, how its files get into the app's private storage (the WebView's files have no readable path, so they are
// staged in 1.5 MB pieces), and how the item's uploads map onto the create call's form fields (the same mapping as
// buildOutboxFormData in post-outbox-exec.ts, which native mirrors in BackgroundUploadWorker.buildCreateFields).
// Everything the browser or the plugin does is injected, so the mapping and the order of calls are unit-tested.

import type { NativeUploader, NativeResult, OutboxItem, OutboxKind } from "@/lib/post-outbox";
import type { BackgroundUploadPlugin, NativeFileSpec } from "@/lib/background-upload-native";
import type { TokenKind } from "@/lib/background-token-client";
import { OUTBOX_PRIVATE_FIELD_PREFIX, OUTBOX_URL_IMAGES_FIELD } from "@/lib/post-outbox-exec";

/** 3 x 512 KB: a multiple of 3 so every piece but the last base64-encodes without padding. */
export const STAGE_CHUNK_BYTES = 1_572_864;

type FieldTarget = { field: string; asArray?: boolean };

/** Where an upload's URL goes in the create call, by item kind and upload role. */
export function nativeFieldFor(kind: OutboxKind, role: string): FieldTarget | null {
  if (kind === "story") {
    if (role === "media") return { field: "mediaUrl" };
    if (role === "thumb") return { field: "mediaThumbnailUrl" };
  } else if (kind === "muse") {
    if (role === "video") return { field: "videoUrl" };
    if (role === "thumb") return { field: "videoThumbnailUrl" };
    if (role === "audio") return { field: "audioUrl" };
  } else if (kind === "post") {
    if (role === "image") return { field: "mediaUrls", asArray: true };
    if (role === "video") return { field: "videoUrl" };
    if (role === "thumb") return { field: "videoThumbnailUrl" };
  }
  return null;
}

/** The stored form entries the native create call sends as they are (executor-only entries stay behind). */
export function nativeFields(item: OutboxItem): { fields: [string, string][]; arrayTail: string[] } {
  const fields: [string, string][] = [];
  let arrayTail: string[] = [];
  for (const [name, value] of item.fields) {
    if (name === OUTBOX_URL_IMAGES_FIELD) {
      try {
        const parsed = JSON.parse(value) as unknown;
        if (Array.isArray(parsed)) arrayTail = parsed.filter((v): v is string => typeof v === "string");
      } catch {
        // ignore a bad value
      }
      continue;
    }
    if (name.startsWith(OUTBOX_PRIVATE_FIELD_PREFIX)) continue;
    fields.push([name, value]);
  }
  return { fields, arrayTail };
}

export type NativeHandoffDeps = {
  plugin: Pick<BackgroundUploadPlugin, "stageChunk" | "enqueue" | "cancel" | "cancelForUser" | "list" | "drain" | "ack" | "kick">;
  origin: string;
  tokenFor: (userId: string, requestId: string, kind: TokenKind) => Promise<{ token: string; expiresAt: number } | null>;
  /** A video's poster frame, made on the device (the web executor's captureVideoFrameDetailed). */
  captureFrame: (file: File) => Promise<{ frame: File | null }>;
  /** Resizes a photo the way the upload client does before it goes up (null/same file when nothing to do). */
  resizeImage: (file: File) => Promise<File>;
  /** Clears the token reservation (sign-out / account switch). */
  clearTokens: (userId: string) => void;
  available: () => boolean;
};

const RESIZABLE_UPLOAD_KINDS = new Set(["post-image"]);

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function createNativeUploader(deps: NativeHandoffDeps): NativeUploader {
  async function stage(id: string, fileId: string, file: Blob): Promise<void> {
    for (let offset = 0, first = true; offset < file.size || first; offset += STAGE_CHUNK_BYTES, first = false) {
      const base64 = await toBase64(file.slice(offset, Math.min(file.size, offset + STAGE_CHUNK_BYTES)));
      await deps.plugin.stageChunk({ id, fileId, base64, first });
    }
  }

  return {
    isAvailable: () => deps.available(),

    async handOff(item, getFile) {
      const token = await deps.tokenFor(item.userId, item.clientRequestId, item.kind);
      if (!token) return "later";
      const files: NativeFileSpec[] = [];
      try {
        for (const upload of item.uploads) {
          const target = nativeFieldFor(item.kind, upload.role);
          if (!target) continue;
          const spec: NativeFileSpec = {
            fileId: upload.id,
            uploadKind: upload.uploadKind,
            name: upload.name,
            mime: upload.type,
            field: target.field,
            asArray: target.asArray,
          };
          if (upload.result) {
            files.push({ ...spec, resultUrl: upload.result.url });
            continue;
          }
          let file: File | null;
          if (upload.deriveFrameOf) {
            const source = await getFile(upload.deriveFrameOf);
            const captured = source ? await deps.captureFrame(source) : { frame: null };
            file = captured.frame;
            if (!file) {
              // A poster frame the post can do without; a Story needs its still, so it stays with the web outbox.
              if (item.kind !== "story") continue;
              await deps.plugin.cancel({ id: item.id }).catch(() => {});
              return "later";
            }
          } else {
            file = await getFile(upload.id);
            if (!file) {
              await deps.plugin.cancel({ id: item.id }).catch(() => {});
              return "unreadable";
            }
            if (RESIZABLE_UPLOAD_KINDS.has(upload.uploadKind)) file = await deps.resizeImage(file);
          }
          await stage(item.id, upload.id, file);
          files.push({ ...spec, name: file.name || upload.name, mime: file.type || upload.type });
        }
        const { fields, arrayTail } = nativeFields(item);
        await deps.plugin.enqueue({
          id: item.id,
          userId: item.userId,
          clientRequestId: item.clientRequestId,
          kind: item.kind,
          token: token.token,
          tokenExpiresAt: token.expiresAt,
          origin: deps.origin,
          fields,
          files,
          arrayTail,
        });
        return "ok";
      } catch {
        await deps.plugin.cancel({ id: item.id }).catch(() => {});
        return "later";
      }
    },

    async cancel(id) {
      await deps.plugin.cancel({ id }).catch(() => {});
    },

    async cancelForUser(userId) {
      deps.clearTokens(userId);
      await deps.plugin.cancelForUser({ userId }).catch(() => {});
    },

    async drain(userId): Promise<NativeResult[]> {
      const { results } = await deps.plugin.drain({ userId });
      return (results ?? []).map((r) => ({ id: r.id, ok: r.ok === true, code: r.code }));
    },

    async ack(ids) {
      if (ids.length > 0) await deps.plugin.ack({ ids }).catch(() => {});
    },

    async active(userId) {
      try {
        const { jobs } = await deps.plugin.list();
        return (jobs ?? []).filter((j) => j.userId === userId).map((j) => j.id);
      } catch {
        return null;
      }
    },

    async kick() {
      await deps.plugin.kick().catch(() => {});
    },
  };
}

/** Native results that mean "the web should take it back" (its cookie session may still be good, and it words them). */
export const NATIVE_BACK_TO_WEB_CODES: ReadonlySet<string> = new Set([
  "unauthorized",
  "forbidden",
  "stale_deployment",
  "token_expired",
  "cancelled",
]);
