/**
 * Private chat media: the same-origin addresses pages hold instead of raw file URLs, and the signed-link lifetimes
 * (CLAUDE.md "Private chat media"). Pure and client-safe; the server half is chat-media-access.ts and the routes under
 * src/app/api/chat-media/.
 *
 * A page never holds a chat file's storage URL or key (non-view-once media; view-once has its own flow). It holds
 * `/api/chat-media/<messageId>/<variant>`:
 *  - `m` = the message's main file (photo, video, voice note),
 *  - `t` = a video's still frame (the `poster`).
 * `<img>` and `poster` load that path: the route authorises the viewer and answers a 302 to the file. `<video>` and
 * `<audio>` instead ask `POST /api/chat-media/resolve` for a signed link (JSON) and set it as `src`, because whether
 * iOS WKWebView's media loader sends the session cookie to a same-origin route is unproven (design risk R5).
 */

export type ChatMediaVariant = "m" | "t";

export const CHAT_MEDIA_ROUTE_PREFIX = "/api/chat-media/";

/** Up to this many messages per POST /api/chat-media/resolve. */
export const CHAT_MEDIA_RESOLVE_MAX = 50;

// --- Link lifetimes (owner decision: as proposed in the design, D4) ---------------------------------------------------
// Links are signed as of the start of a window, so every request inside one window gets the SAME URL (browser-cacheable,
// one signature per window). A link handed out at the very end of a window still has (life - window) to run.

/** Ordinary chats: 15-minute signing window. */
export const CHAT_MEDIA_WINDOW_SECONDS = 15 * 60;
/** Ordinary chats: an image/frame link lives 30 minutes from the start of its window (so 15-30 min when handed out). */
export const CHAT_MEDIA_IMAGE_LINK_SECONDS = 30 * 60;
/** Ordinary chats: a video/voice-note link lives 2 hours (long videos, seeking), re-minted by the player before expiry. */
export const CHAT_MEDIA_STREAM_LINK_SECONDS = 2 * 60 * 60;
/** Secret chats: shorter, 5-minute window. */
export const SECRET_CHAT_MEDIA_WINDOW_SECONDS = 5 * 60;
/** Secret chats: image/frame link 15 minutes. */
export const SECRET_CHAT_MEDIA_IMAGE_LINK_SECONDS = 15 * 60;
/** Secret chats: video/voice-note link 15 minutes, re-minted by the player. */
export const SECRET_CHAT_MEDIA_STREAM_LINK_SECONDS = 15 * 60;
/** The player asks for a fresh link once less than this is left (or on any playback error). */
export const CHAT_MEDIA_REMINT_BEFORE_MS = 5 * 60 * 1000;

export type ChatMediaLinkPolicy = { windowSeconds: number; imageSeconds: number; streamSeconds: number };

export function chatMediaLinkPolicy(secret: boolean): ChatMediaLinkPolicy {
  return secret
    ? {
        windowSeconds: SECRET_CHAT_MEDIA_WINDOW_SECONDS,
        imageSeconds: SECRET_CHAT_MEDIA_IMAGE_LINK_SECONDS,
        streamSeconds: SECRET_CHAT_MEDIA_STREAM_LINK_SECONDS,
      }
    : {
        windowSeconds: CHAT_MEDIA_WINDOW_SECONDS,
        imageSeconds: CHAT_MEDIA_IMAGE_LINK_SECONDS,
        streamSeconds: CHAT_MEDIA_STREAM_LINK_SECONDS,
      };
}

/**
 * The signing window `nowMs` falls in: its start (the presign `signingDate`), and the seconds left in it (the redirect's
 * `max-age`, at least 1). A cached redirect therefore never outlives its window, and the link it points to is valid for
 * at least (link life - window) after that.
 */
export function chatMediaSigningWindow(nowMs: number, windowSeconds: number) {
  const windowMs = windowSeconds * 1000;
  const startMs = Math.floor(nowMs / windowMs) * windowMs;
  const remainingSeconds = Math.max(1, Math.ceil((startMs + windowMs - nowMs) / 1000));
  return { signingDate: new Date(startMs), remainingSeconds };
}

// --- Paths --------------------------------------------------------------------------------------------------------------

// Message ids are cuids (lowercase letters and digits). Anything else is not a message this route can serve.
const MESSAGE_ID = /^[a-z0-9]{20,40}$/;

export function isChatMediaMessageId(id: unknown): id is string {
  return typeof id === "string" && MESSAGE_ID.test(id);
}

export function isChatMediaVariant(v: unknown): v is ChatMediaVariant {
  return v === "m" || v === "t";
}

/** `/api/chat-media/<messageId>/<variant>`: relative and same-origin, so the viewer's session cookie goes with it. */
export function chatMediaPath(messageId: string, variant: ChatMediaVariant): string {
  return `${CHAT_MEDIA_ROUTE_PREFIX}${messageId}/${variant}`;
}

/** The route's two segments, validated; null for anything else (answered 404). */
export function parseChatMediaRoute(messageId: unknown, variant: unknown): { messageId: string; variant: ChatMediaVariant } | null {
  if (!isChatMediaMessageId(messageId) || !isChatMediaVariant(variant)) return null;
  return { messageId, variant };
}

/** Whether `src` is one of our chat-media route paths (as opposed to an optimistic `blob:` preview or a Giphy URL). */
export function parseChatMediaPath(src: string | null | undefined): { messageId: string; variant: ChatMediaVariant } | null {
  if (!src || !src.startsWith(CHAT_MEDIA_ROUTE_PREFIX)) return null;
  const rest = src.slice(CHAT_MEDIA_ROUTE_PREFIX.length).split("/");
  if (rest.length !== 2) return null;
  return parseChatMediaRoute(rest[0], rest[1]);
}

/** The absolute form of a route path, for a file the user keeps (the data export). Opens while signed in. */
export function absoluteChatMediaUrl(path: string, appUrl: string | undefined): string {
  const base = (appUrl || "https://yukon3t.com").replace(/\/$/, "");
  return `${base}${path}`;
}

/** CSRF guard header for POST /api/chat-media/resolve (isSameOriginUploadRequest), like `x-yk-download`. */
export const CHAT_MEDIA_RESOLVE_HEADER = "x-yk-chat-media";

export type ChatMediaResolvedLink = { id: string; variant: ChatMediaVariant; url: string | null; expiresAt: number | null };

export type ChatMediaResolveAnswer = { ok: true; links: ChatMediaResolvedLink[] } | { ok: false; error: string };
