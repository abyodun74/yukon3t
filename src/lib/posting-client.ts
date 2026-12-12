"use client";

import { backoffDelayMs } from "@/lib/fetch-retry";
import { classifyPostingTransport, retryAfterHeaderMs, type PostingTransport } from "@/lib/posting-outcome";
import { holdReload } from "@/lib/stale-build";
import { UPLOAD_ROUTE_HEADER } from "@/lib/upload-route-guard";

/**
 * Sends one "create" request (Story, Muse, Collab; same shape as post-create-client.ts for Feed posts) to its route with
 * its own timeout per try and abort, and repeats it when the outcome is unknown. Every body carries a clientRequestId
 * that stays the same for every try of one item, so a repeated request after a lost answer returns the stored result
 * instead of creating a second one (the server answers a key it already stored with success, before any limiter).
 *
 * Outcomes (posting-outcome.ts): ok / retry (network, timeout, 5xx: silent, exponential backoff with jitter) / wait
 * (a limiter: quiet "waiting a moment", then the same request again) / stop (a refusal or stale deployment or signed
 * out: never retried). A try never hangs: each has an AbortController timer. Never throws.
 */

export type PostingStatus = "retrying" | "waiting";

export type PostingResult =
  | { ok: true; json: Record<string, unknown>; attempts: number }
  /** `code` is the server's refusal, or network / timeout / server_error / rate_limited after the retries ran out, or stale_deployment / unauthorized / aborted. */
  | { ok: false; code: string; json: Record<string, unknown> | null; attempts: number };

export const POSTING_TRY_TIMEOUT_MS = 30_000;
/** Tries (the first included) for an unknown outcome: network, timeout, 5xx. */
export const POSTING_MAX_TRIES = 5;
/** Quiet waits for a limiter before giving up and saying so. */
export const POSTING_MAX_RATE_WAITS = 5;
/** After this much time since the first try no further retry is scheduled (the one under way finishes). */
export const POSTING_DEADLINE_MS = 180_000;

export type RunPostingOptions = {
  /** One try; resolves with what the transport saw and never rejects. */
  send: (signal: AbortSignal) => Promise<PostingTransport>;
  signal?: AbortSignal;
  /** Called with "retrying" / "waiting" right before a pause, and null when the next try starts. Display only. */
  onStatus?: (status: PostingStatus | null) => void;
  /** Resolves when a try is worth sending (back online, app in front). Bounded by the caller, must not hang. Default: browser. */
  waitUntilReady?: (maxWaitMs: number) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  tryTimeoutMs?: number;
  maxTries?: number;
  maxRateWaits?: number;
  deadlineMs?: number;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runPosting(options: RunPostingOptions): Promise<PostingResult> {
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const maxTries = options.maxTries ?? POSTING_MAX_TRIES;
  const maxRateWaits = options.maxRateWaits ?? POSTING_MAX_RATE_WAITS;
  const deadlineMs = options.deadlineMs ?? POSTING_DEADLINE_MS;
  const startedAt = now();
  const status = (s: PostingStatus | null) => {
    try {
      options.onStatus?.(s);
    } catch {
      // display only
    }
  };

  let tries = 0;
  let rateWaits = 0;
  let last: { code: string; json: Record<string, unknown> | null } = { code: "network", json: null };
  try {
    for (;;) {
      if (options.signal?.aborted) return { ok: false, code: "aborted", json: null, attempts: tries };
      tries++;
      const verdict = classifyPostingTransport(await options.send(options.signal ?? new AbortController().signal));
      if (verdict.type === "ok") return { ok: true, json: verdict.json, attempts: tries };
      if (verdict.type === "stop") return { ok: false, code: verdict.code, json: verdict.json, attempts: tries };

      const elapsed = now() - startedAt;
      if (verdict.type === "wait") {
        last = { code: "rate_limited", json: null };
        rateWaits++;
        if (rateWaits > maxRateWaits || elapsed + verdict.waitMs > deadlineMs) {
          return { ok: false, ...last, attempts: tries };
        }
        status("waiting");
        await sleep(verdict.waitMs);
      } else {
        last = { code: verdict.code, json: null };
        const delay = backoffDelayMs(tries, { baseMs: 1000, random: options.random });
        if (tries >= maxTries || elapsed + delay > deadlineMs) return { ok: false, ...last, attempts: tries };
        status("retrying");
        await sleep(delay);
      }
      if (options.signal?.aborted) return { ok: false, code: "aborted", json: null, attempts: tries };
      // Offline or backgrounded: wait until a try can work instead of burning one, but never past the deadline.
      const remaining = Math.max(0, deadlineMs - (now() - startedAt));
      await (options.waitUntilReady ?? waitUntilReadyInBrowser)(remaining).catch(() => {});
      status(null);
    }
  } finally {
    status(null);
  }
}

/** Resolves once the browser is online and the page is visible, or after maxWaitMs, whichever comes first. */
export function waitUntilReadyInBrowser(maxWaitMs: number): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") return Promise.resolve();
  const ready = () => navigator.onLine !== false && document.visibilityState !== "hidden";
  if (ready()) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", check);
      resolve();
    };
    const check = () => {
      if (ready()) finish();
    };
    const timer = setTimeout(finish, Math.max(0, maxWaitMs));
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", check);
  });
}

/** One POST of a FormData to `url` with a timer per try. Never rejects. */
export function formSender(
  url: string,
  fd: FormData,
  options: { tryTimeoutMs?: number; fetchImpl?: typeof fetch } = {},
): (signal: AbortSignal) => Promise<PostingTransport> {
  const timeoutMs = options.tryTimeoutMs ?? POSTING_TRY_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  return async (outer) => {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const forward = () => controller.abort();
    outer.addEventListener("abort", forward, { once: true });
    try {
      const res = await fetchImpl(url, {
        method: "POST",
        body: fd,
        credentials: "same-origin",
        cache: "no-store",
        headers: { [UPLOAD_ROUTE_HEADER]: "1" },
        signal: controller.signal,
      });
      let json: unknown = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      return { kind: "response", status: res.status, json, retryAfterMs: retryAfterHeaderMs(res.headers?.get?.("Retry-After")) };
    } catch {
      if (outer.aborted) return { kind: "aborted" };
      return timedOut ? { kind: "timeout" } : { kind: "network" };
    } finally {
      clearTimeout(timer);
      outer.removeEventListener("abort", forward);
    }
  };
}

type CreateOptions = Pick<RunPostingOptions, "signal" | "onStatus" | "sleep" | "now" | "random" | "waitUntilReady"> & {
  fetchImpl?: typeof fetch;
  tryTimeoutMs?: number;
};

async function submit(url: string, fd: FormData, options: CreateOptions): Promise<PostingResult> {
  // In-flight work: a stale-build reload must not tear the page down mid-post.
  const release = holdReload("work");
  try {
    return await runPosting({
      ...options,
      send: formSender(url, fd, { tryTimeoutMs: options.tryTimeoutMs, fetchImpl: options.fetchImpl }),
    });
  } finally {
    release();
  }
}

export const STORY_CREATE_URL = "/api/stories";
export const MUSE_CREATE_URL = "/api/muse";
export const COLLAB_CREATE_URL = "/api/collab";

/** createStory through POST /api/stories. The FormData must carry a clientRequestId, the same for every retry of one item. */
export function submitCreateStory(fd: FormData, options: CreateOptions = {}) {
  return submit(STORY_CREATE_URL, fd, options);
}

/** createMuse through POST /api/muse. */
export function submitCreateMuse(fd: FormData, options: CreateOptions = {}) {
  return submit(MUSE_CREATE_URL, fd, options);
}

/** The Collab create through POST /api/collab. */
export function submitCreateCollab(fd: FormData, options: CreateOptions = {}) {
  return submit(COLLAB_CREATE_URL, fd, options);
}
