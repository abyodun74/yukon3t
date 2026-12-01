"use client";

import { useEffect, useState } from "react";
import { VIDEO_SAVE_MAX_TARGETS, videoSaveKey, type VideoSaveTarget } from "@/lib/original-video-save-shared";

// Asked through a route (POST /api/video-save), never a Server Action: Next runs a page's Server Actions one at a
// time, and a chat full of video messages must not hold up sending. Every video that mounts within BATCH_DELAY_MS
// shares one request.
const BATCH_DELAY_MS = 30;

// Only a "yes" is remembered for the page session: whether an older video counts as a Muse copy can't flip to "no"
// later (a copy is never older than its Muse). A "no" or a failure is asked again next time it is shown.
const allowedKeys = new Set<string>();
let pending: { target: VideoSaveTarget; resolve: (allowed: boolean) => void }[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

type Fetcher = (targets: VideoSaveTarget[]) => Promise<Record<string, boolean>>;

async function fetchAllowed(targets: VideoSaveTarget[]): Promise<Record<string, boolean>> {
  const res = await fetch("/api/video-save", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ targets }),
    cache: "no-store",
  });
  if (!res.ok) return {};
  const data = (await res.json()) as { allowed?: Record<string, unknown> };
  const out: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(data.allowed ?? {})) out[key] = value === true;
  return out;
}

let fetcher: Fetcher = fetchAllowed;
/** Tests only. */
export function setVideoSaveFetcherForTests(next: Fetcher | null) {
  fetcher = next ?? fetchAllowed;
  allowedKeys.clear();
}

async function flush() {
  timer = null;
  const batch = pending;
  pending = [];
  for (let i = 0; i < batch.length; i += VIDEO_SAVE_MAX_TARGETS) {
    const chunk = batch.slice(i, i + VIDEO_SAVE_MAX_TARGETS);
    let answers: Record<string, boolean> = {};
    try {
      answers = await fetcher(chunk.map((p) => p.target));
    } catch {
      answers = {};
    }
    for (const { target, resolve } of chunk) {
      const allowed = answers[videoSaveKey(target)] === true;
      if (allowed) allowedKeys.add(videoSaveKey(target));
      resolve(allowed);
    }
  }
}

/** Server-decided, fail-closed: true only when the server said so for this target. */
export function askOriginalVideoSave(target: VideoSaveTarget): Promise<boolean> {
  if (allowedKeys.has(videoSaveKey(target))) return Promise.resolve(true);
  return new Promise((resolve) => {
    pending.push({ target, resolve });
    if (!timer) timer = setTimeout(() => void flush(), BATCH_DELAY_MS);
  });
}

/**
 * Whether the original file of this video may be saved (the viewer's Save button, the native controls' download).
 * False until the server answers yes, for no target, and on any failure: a Muse copy is never offered unbranded.
 */
export function useOriginalVideoSave(target: VideoSaveTarget | null): boolean {
  const kind = target?.kind;
  const id = target?.id;
  const [allowed, setAllowed] = useState<{ key: string; value: boolean } | null>(null);
  useEffect(() => {
    if (!kind || !id) return;
    let live = true;
    void askOriginalVideoSave({ kind, id }).then((value) => {
      if (live) setAllowed({ key: `${kind}:${id}`, value });
    });
    return () => {
      live = false;
    };
  }, [kind, id]);
  return Boolean(kind && id && allowed?.key === `${kind}:${id}` && allowed.value);
}
