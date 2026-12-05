"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { parseChatMediaPath } from "@/lib/chat-media-links";
import { chatMediaLinkResolver, remintDelayMs } from "@/lib/chat-media-player";

// A playback error asks for a fresh link at most this often, so a file that is really gone can't loop.
const ERROR_REMINT_MIN_GAP_MS = 30_000;

/**
 * The `src` for a chat `<video>` / `<audio>` (CLAUDE.md "Private chat media"). `path` is the bubble's `mediaSrc`:
 *  - a `/api/chat-media/<id>/<variant>` path is resolved to a playable link through POST /api/chat-media/resolve
 *    (cookie-authenticated fetch; see chat-media-player.ts), re-minted shortly before it expires and after a playback
 *    error, keeping the position (and playing state) across the swap;
 *  - anything else (the optimistic bubble's `blob:` preview) is used as it is.
 * Until the link arrives (or if the viewer may not open it) the element has no src.
 */
export function useChatMediaSource(
  path: string | null,
  element: RefObject<HTMLMediaElement | null>,
): { src: string | undefined; onError: () => void } {
  const route = parseChatMediaPath(path);
  const id = route?.messageId ?? null;
  const variant = route?.variant ?? null;
  const [link, setLink] = useState<{ for: string; url: string | null; expiresAt: number | null } | null>(null);
  const lastErrorRemintAt = useRef(0);
  const key = id && variant ? `${id}/${variant}` : null;

  const current = useRef<{ for: string; url: string | null } | null>(null);
  const apply = useCallback(
    (forKey: string, next: { url: string | null; expiresAt: number | null }) => {
      const prev = current.current;
      const el = element.current;
      // Swapping the src of an element that was already playing this file: put it back where it was.
      if (prev && prev.for === forKey && prev.url && next.url && prev.url !== next.url && el) {
        const at = el.currentTime;
        const wasPlaying = !el.paused;
        const restore = () => {
          el.removeEventListener("loadedmetadata", restore);
          try {
            if (at > 0) el.currentTime = at;
            if (wasPlaying) void el.play().catch(() => {});
          } catch {
            // The element went away; nothing to restore.
          }
        };
        el.addEventListener("loadedmetadata", restore);
      }
      current.current = { for: forKey, url: next.url };
      setLink({ for: forKey, ...next });
    },
    [element],
  );

  useEffect(() => {
    if (!id || !variant || !key) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = (force: boolean) => {
      void chatMediaLinkResolver()
        .resolve(id, variant, { force })
        .then((next) => {
          if (cancelled) return;
          apply(key, next);
          const delay = remintDelayMs(next, Date.now());
          if (delay !== null) {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => load(true), delay);
          }
        });
    };
    load(false);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [id, variant, key, apply]);

  const onError = useCallback(() => {
    if (!id || !variant || !key) return;
    const now = Date.now();
    if (now - lastErrorRemintAt.current < ERROR_REMINT_MIN_GAP_MS) return;
    lastErrorRemintAt.current = now;
    void chatMediaLinkResolver()
      .resolve(id, variant, { force: true })
      .then((next) => apply(key, next));
  }, [id, variant, key, apply]);

  if (!route) return { src: path ?? undefined, onError };
  return { src: link && link.for === key && link.url ? link.url : undefined, onError };
}
