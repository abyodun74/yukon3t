import {
  CHAT_MEDIA_REMINT_BEFORE_MS,
  CHAT_MEDIA_RESOLVE_HEADER,
  CHAT_MEDIA_RESOLVE_MAX,
  type ChatMediaResolveAnswer,
  type ChatMediaVariant,
} from "@/lib/chat-media-links";

/**
 * Client half of private chat media playback (CLAUDE.md "Private chat media"): turns `/api/chat-media/<id>/<variant>`
 * paths into playable links for `<video>` / `<audio>` through POST /api/chat-media/resolve, batching every request made
 * in the same tick (up to 50 per call), caching each link until shortly before it expires, and deduplicating requests
 * in flight. No DOM here, so it is unit-tested directly (chat-media-player.test.ts); the React hook is
 * use-chat-media-source.ts.
 */

export type ResolvedLink = { url: string | null; expiresAt: number | null };

/** Whether a cached link can still be handed to a player (more than the re-mint margin left, or no expiry). */
export function linkStillUsable(link: ResolvedLink, nowMs: number): boolean {
  if (!link.url) return false;
  return link.expiresAt === null || link.expiresAt - nowMs > CHAT_MEDIA_REMINT_BEFORE_MS;
}

/** When to fetch a fresh link for a playing element: the re-mint margin before expiry (null = never). */
export function remintDelayMs(link: ResolvedLink, nowMs: number): number | null {
  if (!link.url || link.expiresAt === null) return null;
  return Math.max(0, link.expiresAt - CHAT_MEDIA_REMINT_BEFORE_MS - nowMs);
}

type Pending = { id: string; variant: ChatMediaVariant; resolve: (link: ResolvedLink) => void };

export function createChatMediaLinkResolver(deps: {
  fetch: typeof fetch;
  now?: () => number;
  schedule?: (run: () => void) => void;
}) {
  const now = deps.now ?? (() => Date.now());
  const schedule = deps.schedule ?? ((run: () => void) => setTimeout(run, 0));
  const cache = new Map<string, ResolvedLink>();
  const inFlight = new Map<string, Promise<ResolvedLink>>();
  let queue: Pending[] = [];
  let scheduled = false;

  async function send(batch: Pending[]) {
    let answer: ChatMediaResolveAnswer | null = null;
    try {
      const res = await deps.fetch("/api/chat-media/resolve", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json", [CHAT_MEDIA_RESOLVE_HEADER]: "1" },
        body: JSON.stringify({ items: batch.map(({ id, variant }) => ({ id, variant })) }),
      });
      answer = (await res.json()) as ChatMediaResolveAnswer;
    } catch {
      answer = null;
    }
    for (const item of batch) {
      const key = `${item.id}/${item.variant}`;
      const found = answer && answer.ok ? answer.links.find((l) => l.id === item.id && l.variant === item.variant) : null;
      const link: ResolvedLink = found ? { url: found.url, expiresAt: found.expiresAt } : { url: null, expiresAt: null };
      // A failed call (network, 429, 5xx) is not cached: the next play / error asks again.
      if (found) cache.set(key, link);
      inFlight.delete(key);
      item.resolve(link);
    }
  }

  function flush() {
    scheduled = false;
    const all = queue;
    queue = [];
    for (let i = 0; i < all.length; i += CHAT_MEDIA_RESOLVE_MAX) void send(all.slice(i, i + CHAT_MEDIA_RESOLVE_MAX));
  }

  /** A playable link for one message file. `force` skips the cache (after a playback error). */
  function resolve(id: string, variant: ChatMediaVariant, opts: { force?: boolean } = {}): Promise<ResolvedLink> {
    const key = `${id}/${variant}`;
    const cached = cache.get(key);
    if (!opts.force && cached && linkStillUsable(cached, now())) return Promise.resolve(cached);
    const running = inFlight.get(key);
    if (running) return running;
    cache.delete(key);
    const promise = new Promise<ResolvedLink>((done) => {
      queue.push({ id, variant, resolve: done });
      if (!scheduled) {
        scheduled = true;
        schedule(flush);
      }
    });
    inFlight.set(key, promise);
    return promise;
  }

  return { resolve, forget: (id: string, variant: ChatMediaVariant) => cache.delete(`${id}/${variant}`) };
}

let shared: ReturnType<typeof createChatMediaLinkResolver> | null = null;

/** The page-wide resolver (one cache and one batch queue per tab). */
export function chatMediaLinkResolver() {
  if (!shared) shared = createChatMediaLinkResolver({ fetch: (...args) => fetch(...args) });
  return shared;
}
