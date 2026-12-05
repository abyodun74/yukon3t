/**
 * The private chat media rollout switch, CHAT_MEDIA_PRIVATE = off | secret | all (server-read; CLAUDE.md "Private chat
 * media"). It decides only where NEW chat media is uploaded:
 *  - off    (default, also for an unset, empty or unknown value): every new chat file goes to the public bucket as before;
 *  - secret: new media in secret chats goes to the private chat bucket (Phase 2);
 *  - all:    new media in EVERY chat (1:1, group, Collab, secret) goes to the private chat bucket (Phase 3).
 * Media already stored privately keeps being served whatever this says, so setting it back is a safe rollback.
 *
 * TEMPORARY, like the legacy-URL bridge in chat-media-resolve.ts: removed in Phase 5, when private is the only path
 * (the owner's "no fallbacks on update" rule; it exists only because the rollout is staged). Read only through
 * newChatMediaGoesPrivate / chatMediaPrivateScope below (the composers' upload purpose, the send actions' check).
 *
 * A value other than the three is treated as `off` and reported once per instance (a typo must never turn privacy on
 * half-way, nor take uploads down).
 */
export type ChatMediaPrivateMode = "off" | "secret" | "all";

export function parseChatMediaPrivateMode(raw: string | null | undefined): { mode: ChatMediaPrivateMode; valid: boolean } {
  if (raw === undefined || raw === null) return { mode: "off", valid: true };
  const value = raw.trim().toLowerCase();
  if (value === "" || value === "off") return { mode: "off", valid: true };
  if (value === "secret" || value === "all") return { mode: value, valid: true };
  return { mode: "off", valid: false };
}

let reportedInvalid = false;

/** The mode for this server instance (env read on every call, so tests and a redeploy see changes). */
export function chatMediaPrivateMode(env: Record<string, string | undefined> = process.env): ChatMediaPrivateMode {
  const parsed = parseChatMediaPrivateMode(env.CHAT_MEDIA_PRIVATE);
  if (!parsed.valid && !reportedInvalid) {
    reportedInvalid = true;
    console.error("[chat-media] CHAT_MEDIA_PRIVATE has an unknown value; treating it as off");
  }
  return parsed.mode;
}

/**
 * Whether a new upload into this chat goes to the private chat bucket. Needs the bucket too. `secret`: only a secret
 * chat (Phase 2); `all`: every chat (Phase 3).
 */
export function newChatMediaGoesPrivate(mode: ChatMediaPrivateMode, chat: { secret: boolean }, bucketConfigured: boolean) {
  if (!bucketConfigured) return false;
  if (mode === "all") return true;
  return mode === "secret" && chat.secret;
}

/**
 * What a page tells a composer about where new files go, before it knows whether the chat is (still) secret:
 * "none" = public bucket, "secret" = private while the chat is secret, "all" = always private. The server decides
 * again on every send (newChatMediaGoesPrivate), so a stale page is refused, never stored the wrong way.
 */
export type ChatMediaPrivateScope = "none" | "secret" | "all";

export function chatMediaPrivateScope(mode: ChatMediaPrivateMode, bucketConfigured: boolean): ChatMediaPrivateScope {
  if (!bucketConfigured || mode === "off") return "none";
  return mode;
}

/** The client half of newChatMediaGoesPrivate: whether this composer uploads to the chat bucket right now. */
export function composerUsesPrivateMedia(scope: ChatMediaPrivateScope, secretActive: boolean): boolean {
  return scope === "all" || (scope === "secret" && secretActive);
}
