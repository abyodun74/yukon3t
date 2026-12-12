import { captureError } from "@/lib/error-tracking";

/**
 * Runs a side effect that follows a successful create (notifications, invites, embeddings, cache revalidation). Once the
 * row exists the request IS a success: a repeat with the same clientRequestId answers success from the early return and
 * never re-runs these, so letting one throw would return a 500 and silently skip the rest for good. A failure is logged
 * and reported (never silent) and never fails the request. Returns whether it ran without throwing.
 */
export async function bestEffort(action: string, fn: () => unknown, context?: Record<string, unknown>): Promise<boolean> {
  try {
    await fn();
    return true;
  } catch (err) {
    console.error(`[${action}] post-create step failed (the item was created)`, err);
    try {
      await captureError(err, { action, step: "post_create", ...context });
    } catch {
      // reporting must never fail the request either
    }
    return false;
  }
}
