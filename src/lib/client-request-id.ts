// Per-submission keys that make a write idempotent: the browser makes one per thing it sends (a post, a chat message),
// reuses it for every retry of that same thing, and the server answers a key it has already stored with what it
// stored instead of creating a second copy (Post.clientRequestId, Message.clientRequestId). Client-safe.

/** The client's key (a UUID or similar), or null when absent or malformed. */
export function parseClientRequestId(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9-]{8,64}$/.test(value) ? value : null;
}

let reservedSource: (() => string | null) | null = null;

/**
 * Lets the native app hand out keys the background uploader's token already covers (background-token-client.ts):
 * a post made offline then has a key a token exists for, so it can be handed to the native uploader without a network
 * call. Browsers never set one.
 */
export function setReservedRequestIdSource(source: (() => string | null) | null): void {
  reservedSource = source;
}

/** A random key, never taken from the reserved pool (outbox item ids and the like). */
export function newRandomId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** A fresh key, accepted by parseClientRequestId (a reserved one when the native app has one, else random). */
export function newClientRequestId(): string {
  try {
    const reserved = reservedSource?.() ?? null;
    if (reserved && parseClientRequestId(reserved)) return reserved;
  } catch {
    // fall through to a random key
  }
  return newRandomId();
}
