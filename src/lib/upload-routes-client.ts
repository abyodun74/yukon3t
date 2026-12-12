"use client";

import { FetchTimeoutError } from "@/lib/fetch-retry";
import { retryAfterHeaderMs } from "@/lib/posting-outcome";
import { UPLOAD_ROUTE_HEADER } from "@/lib/upload-route-guard";

/**
 * The multipart start / complete / abort calls and the Android native video start, through their routes
 * (POST /api/uploads/multipart/start|complete|abort and /api/uploads/native-video) instead of Server Actions, which run
 * one at a time per tab with no timeout (a hung one blocked every later upload and post). Same answers as the actions
 * they front. Each call has its own timeout; it REJECTS on a failed fetch, a timeout or a 5xx so the caller's withRetry
 * tries again, and returns a plain `{ error }` for what is not worth repeating (404 stale_deployment, 401 unauthorized,
 * 429 rate_limited with retryAfterMs, 4xx refusals).
 */
export const MULTIPART_ROUTE_TIMEOUT_MS = 15_000;
export const MULTIPART_COMPLETE_TIMEOUT_MS = 60_000;

type RouteError = { error: "stale_deployment" | "unauthorized" | "forbidden" | "rate_limited" | "invalid"; retryAfterMs?: number };

async function postForm<T>(url: string, fd: FormData, timeoutMs: number): Promise<T | RouteError> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      body: fd,
      credentials: "same-origin",
      cache: "no-store",
      headers: { [UPLOAD_ROUTE_HEADER]: "1" },
      signal: controller.signal,
    });
    if (res.status === 404) return { error: "stale_deployment" };
    if (res.status === 401) return { error: "unauthorized" };
    if (res.status === 403) return { error: "forbidden" };
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (res.status === 429) {
      const fromBody = json && typeof json === "object" ? (json as { retryAfterMs?: unknown }).retryAfterMs : undefined;
      return {
        error: "rate_limited",
        retryAfterMs: typeof fromBody === "number" ? fromBody : (retryAfterHeaderMs(res.headers.get("Retry-After")) ?? undefined),
      };
    }
    if (res.status === 400 || res.status === 413) return { error: "invalid" };
    if (!res.ok || !json || typeof json !== "object") throw new Error(`route_${res.status}`);
    return json as T;
  } catch (err) {
    if (timedOut) throw new FetchTimeoutError(timeoutMs);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export type StartMultipartAnswer =
  | { error: null; key: string; uploadId: string; partSize: number; partUrls: string[]; publicUrl?: string | null }
  | { error: string; retryAfterMs?: number };
export type StartNativeAnswer =
  | { error: null; key: string; uploadId: string; partUrl: string; publicUrl: string }
  | { error: string; retryAfterMs?: number };
export type SimpleAnswer = { error: string | null };

export const startMultipartViaRoute = (fd: FormData) =>
  postForm<StartMultipartAnswer>("/api/uploads/multipart/start", fd, MULTIPART_ROUTE_TIMEOUT_MS);
export const startNativeVideoViaRoute = (fd: FormData) =>
  postForm<StartNativeAnswer>("/api/uploads/native-video", fd, MULTIPART_ROUTE_TIMEOUT_MS);
export const completeMultipartViaRoute = (fd: FormData) =>
  postForm<SimpleAnswer>("/api/uploads/multipart/complete", fd, MULTIPART_COMPLETE_TIMEOUT_MS);
export const abortMultipartViaRoute = (fd: FormData) =>
  postForm<SimpleAnswer>("/api/uploads/multipart/abort", fd, MULTIPART_ROUTE_TIMEOUT_MS);
