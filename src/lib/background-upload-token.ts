import { encode, decode } from "next-auth/jwt";

// The short-lived bearer token the native background uploader (Android WorkManager / iOS background URLSession) sends
// instead of the WebView's session cookie, so a queued post can still be sent after the app was swiped away.
//
// Same signed-token pattern as hidden-unlock-token.ts / the session cookie: an Auth.js-encoded token (an encrypted,
// authenticated JWE: the contents are opaque to the device and cannot be edited), the one session secret
// (auth-cookie.ts sessionSecret, no new env var), and its own salt so it can never be swapped with a session cookie or
// any other signed value this app issues. Pure (no cookies, no database) so it can be unit-tested; the request-time
// rules (scope, user state, revocation) are in background-bearer.ts.
//
// What a token can do, and nothing else:
//   - belongs to ONE user (`sub`), for at most BG_TOKEN_MAX_AGE_SECONDS;
//   - names up to BG_MAX_REQUEST_IDS clientRequestIds: a create route only accepts a body whose clientRequestId is one
//     of them. That caps HOW MANY items a stolen token can create (one per id, of its kinds); it does NOT bind the
//     content, so a thief holding a token can publish up to that many items of their own choosing. Moderation (the CSAM
//     image check), rate limits, the verified-account gate and sign-out / password-change revocation still apply; the
//     new-device step-up is not re-run (the device id minted in is trusted). Reserved batches are therefore small
//     (BG_RESERVED_MAX_IDS), short (BG_RESERVED_MAX_AGE_SECONDS) and kept only in the app's native private storage;
//   - names the create kinds (story / muse / collab / post) it may use: that decides which create route, and which
//     upload kinds (BG_UPLOAD_KINDS) the presign / multipart routes accept;
//   - carries the device id of the minting (cookie-authenticated, attested, device-checked) foreground session, so the
//     new-device step-up in createPost sees the same device the cookie path would.

export const BG_TOKEN_SALT = "yukon3t.bg-upload";
/** A visible prefix so logs and secret scanners can recognise (and scrub) one. */
export const BG_TOKEN_PREFIX = "ykbg_";
export const BG_TOKEN_MAX_AGE_SECONDS = 36 * 60 * 60;
export const BG_MAX_REQUEST_IDS = 30;
/** A reservation (keys handed out ahead of time for offline posts): fewer keys, shorter life. */
export const BG_RESERVED_MAX_IDS = 8;
export const BG_RESERVED_MAX_AGE_SECONDS = 12 * 60 * 60;

export const BG_CREATE_KINDS = ["story", "muse", "collab", "post"] as const;
export type BgCreateKind = (typeof BG_CREATE_KINDS)[number];

/** The routes a bearer may call, by the tag each route passes to authorizeUploadRoute. Anything else refuses a bearer. */
export type BgRouteScope =
  | "presign"
  | "multipart"
  | "create:story"
  | "create:muse"
  | "create:collab"
  | "create:post";

export const BG_ROUTE_SCOPES: Readonly<Record<string, BgRouteScope>> = {
  "uploads/presign": "presign",
  "uploads/multipart/start": "multipart",
  "uploads/multipart/complete": "multipart",
  "uploads/multipart/abort": "multipart",
  "api/stories": "create:story",
  "api/muse": "create:muse",
  "api/collab": "create:collab",
  "api/posts": "create:post",
};

/** The upload kinds each create kind's files use (post-outbox-enqueue.ts). Collab queues no files. */
export const BG_UPLOAD_KINDS: Readonly<Record<BgCreateKind, readonly string[]>> = {
  story: ["story-image", "story-video", "video-thumb"],
  muse: ["muse-video", "muse-audio", "video-thumb"],
  post: ["post-image", "post-video", "video-thumb"],
  collab: [],
};

export type BgClaims = {
  userId: string;
  requestIds: string[];
  kinds: BgCreateKind[];
  deviceId: string | null;
  /** Seconds since the epoch. A token issued before the user's last session invalidation / sign-out is revoked. */
  issuedAt: number;
  expiresAt: number;
};

export type BgMintInput = {
  userId: string;
  requestIds: readonly string[];
  kinds: readonly BgCreateKind[];
  deviceId?: string | null;
};

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

/** Cleans a mint request: valid ids only, de-duplicated, at most BG_MAX_REQUEST_IDS; known kinds only. Null when nothing usable is left. */
export function normalizeMintRequest(rawIds: unknown, rawKinds: unknown, reserved = false): { requestIds: string[]; kinds: BgCreateKind[] } | null {
  if (!Array.isArray(rawIds) || !Array.isArray(rawKinds)) return null;
  const requestIds = [...new Set(rawIds.filter((v): v is string => typeof v === "string" && REQUEST_ID.test(v)))];
  const kinds = [...new Set(rawKinds.filter((v): v is BgCreateKind => (BG_CREATE_KINDS as readonly string[]).includes(v as string)))];
  if (requestIds.length === 0 || requestIds.length > BG_MAX_REQUEST_IDS || rawIds.length > BG_MAX_REQUEST_IDS) return null;
  if (kinds.length === 0) return null;
  // A per-item token names exactly one key and one kind; only a reservation may carry several (and at most BG_RESERVED_MAX_IDS).
  if (reserved ? requestIds.length > BG_RESERVED_MAX_IDS : requestIds.length !== 1 || rawIds.length !== 1 || kinds.length !== 1 || rawKinds.length !== 1) return null;
  return { requestIds, kinds };
}

export async function mintBackgroundToken(input: BgMintInput, secret: string, maxAgeSeconds = BG_TOKEN_MAX_AGE_SECONDS): Promise<string> {
  const jwe = await encode({
    token: {
      sub: input.userId,
      purpose: "bg-upload",
      rid: [...input.requestIds],
      ck: [...input.kinds],
      did: input.deviceId ?? null,
    },
    secret,
    salt: BG_TOKEN_SALT,
    maxAge: maxAgeSeconds,
  });
  return `${BG_TOKEN_PREFIX}${jwe}`;
}

/** The claims of an untampered, unexpired token, else null. Never throws. */
export async function verifyBackgroundToken(token: string, secret: string): Promise<BgClaims | null> {
  if (!token.startsWith(BG_TOKEN_PREFIX)) return null;
  try {
    const payload = await decode({ token: token.slice(BG_TOKEN_PREFIX.length), secret, salt: BG_TOKEN_SALT });
    if (!payload || payload.purpose !== "bg-upload") return null;
    const { sub, rid, ck, did, iat, exp } = payload as Record<string, unknown>;
    if (typeof sub !== "string" || !sub) return null;
    if (typeof iat !== "number" || typeof exp !== "number") return null;
    if (!Array.isArray(rid) || !rid.every((v) => typeof v === "string" && REQUEST_ID.test(v))) return null;
    if (!Array.isArray(ck) || !ck.every((v) => (BG_CREATE_KINDS as readonly string[]).includes(v as string))) return null;
    if (rid.length === 0 || rid.length > BG_MAX_REQUEST_IDS) return null;
    return {
      userId: sub,
      requestIds: rid as string[],
      kinds: ck as BgCreateKind[],
      deviceId: typeof did === "string" && did ? did : null,
      issuedAt: iat,
      expiresAt: exp,
    };
  } catch {
    return null;
  }
}

/** Whether the token's kinds allow this route. */
export function scopeAllows(claims: Pick<BgClaims, "kinds">, scope: BgRouteScope): boolean {
  if (scope === "presign" || scope === "multipart") {
    return claims.kinds.some((k) => BG_UPLOAD_KINDS[k].length > 0);
  }
  return claims.kinds.includes(scope.slice("create:".length) as BgCreateKind);
}

/** Whether the token may upload files of this kind (the union of its create kinds' upload kinds). */
export function uploadKindAllowed(claims: Pick<BgClaims, "kinds">, uploadKind: string): boolean {
  return claims.kinds.some((k) => BG_UPLOAD_KINDS[k].includes(uploadKind));
}
