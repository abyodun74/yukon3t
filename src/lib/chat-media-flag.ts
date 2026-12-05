/**
 * The private chat media rollout switch, CHAT_MEDIA_PRIVATE = off | secret | all (server-read; CLAUDE.md "Private chat
 * media"). It decides only where NEW chat media is uploaded:
 *  - off    (default, also for an unset, empty or unknown value): every new chat file goes to the public bucket as before;
 *  - secret: new media in secret chats goes to the private chat bucket (Phase 2);
 *  - all:    all new chat media goes there (Phase 3).
 * Media already stored privately keeps being served whatever this says, so setting it back is a safe rollback.
 *
 * TEMPORARY, like the legacy-URL bridge in chat-media-resolve.ts: removed in Phase 5, when private is the only path
 * (the owner's "no fallbacks on update" rule; it exists only because the rollout is staged). Phase 1 reads it nowhere
 * that changes behaviour: nothing uploads privately until Phase 2 wires the composer.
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

/** Whether a new upload into this chat should go to the private chat bucket (Phase 2+). Needs the bucket too. */
export function newChatMediaGoesPrivate(mode: ChatMediaPrivateMode, chat: { secret: boolean }, bucketConfigured: boolean) {
  if (!bucketConfigured) return false;
  return mode === "all" || (mode === "secret" && chat.secret);
}
