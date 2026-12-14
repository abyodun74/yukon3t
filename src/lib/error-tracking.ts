/**
 * Manual error capture — call from a catch block or a client error
 * boundary. instrumentation.ts only handles Sentry's own server/edge SDK
 * init (instrumentation-client.ts handles the browser one); automatic RSC
 * error capture via the `onRequestError` hook was tried and dropped (it
 * broke `next dev` routing under Turbopack in this Next 16 setup — every
 * route started 404ing right after instrumentation compiled, confirmed by
 * removing just that one export), so this manual path is the only
 * error-reporting mechanism right now. No-op — never imports the SDK at
 * all — until a DSN is set, so this carries zero cost or risk when Sentry
 * isn't configured.
 *
 * Checks both SENTRY_DSN and NEXT_PUBLIC_SENTRY_DSN because this one
 * function is called from both server code (actions/API routes, where only
 * the non-public SENTRY_DSN is readable) and client code (error.tsx,
 * native-share.ts, etc., where only the NEXT_PUBLIC_-prefixed one is —
 * webpack never inlines a bare SENTRY_DSN into a browser bundle, so that
 * check alone would silently always no-op client-side even with
 * instrumentation-client.ts's own Sentry.init already having run).
 *
 * The imports name only the function they use (destructured, not `const Sentry = await import(...)`): a whole-module
 * dynamic import keeps every export of @sentry/nextjs, so the browser got an extra ~89KB gzipped chunk (Session
 * Replay, Feedback, Profiling, none of which this app uses) the first time anything was reported.
 */
export async function captureError(
  error: unknown,
  context?: Record<string, unknown>,
  /**
   * `fingerprint`: an explicit, stable Sentry grouping key (e.g. one per purchase), so repeated reports of the same
   * condition land in ONE issue and alert once. Omitted: Sentry's default grouping, exactly as before.
   */
  options?: { fingerprint?: string[] },
) {
  if (!process.env.SENTRY_DSN && !process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  try {
    const { captureException } = await import("@sentry/nextjs");
    if (options?.fingerprint && options.fingerprint.length > 0) {
      captureException(error, { ...(context ? { extra: context } : {}), fingerprint: options.fingerprint });
    } else {
      captureException(error, context ? { extra: context } : undefined);
    }
  } catch {
    // Never let error reporting itself become a new source of errors.
  }
}

/**
 * Leaves a Sentry breadcrumb (attached to whatever error is reported next) instead of an event of its own: for
 * expected, recovered-from conditions. Same no-op-without-DSN rule as captureError; never throws.
 */
export async function recordBreadcrumb(category: string, message: string, data?: Record<string, unknown>) {
  if (!process.env.SENTRY_DSN && !process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  try {
    const { addBreadcrumb } = await import("@sentry/nextjs");
    addBreadcrumb({ category, message, level: "info", data });
  } catch {
    // Same as above.
  }
}

/**
 * An info-level Sentry message (not an exception, never an error-level alert) under one fixed fingerprint: for an
 * expected condition worth counting, such as a device that cannot run calls. Same no-op-without-DSN rule; never throws.
 */
export async function captureNotice(message: string, data: Record<string, unknown>, fingerprint: string[]) {
  if (!process.env.SENTRY_DSN && !process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  try {
    const { captureMessage } = await import("@sentry/nextjs");
    captureMessage(message, { level: "info", extra: data, fingerprint });
  } catch {
    // Same as above.
  }
}

/** Waits (at most `timeoutMs`) for reports already captured to be sent: for a page about to reload itself. */
export async function flushErrors(timeoutMs: number) {
  if (!process.env.SENTRY_DSN && !process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  try {
    const { flush } = await import("@sentry/nextjs");
    await flush(timeoutMs);
  } catch {
    // Same as above: a failed flush must not stop the reload.
  }
}
