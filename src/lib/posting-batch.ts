// Rules for posting a list of independent items (a batch of Stories, a list of text slides) so one failure does not
// kill the rest. Pure and client-safe. Every item carries its own clientRequestId (stable across its retries), so
// sending an item again can never duplicate one that already went through, and a batch can simply be run again for the
// items that are left.
import { needsPersonToAct } from "@/lib/posting-outcome";

/**
 * After this failure, trying the NEXT item is pointless (it would meet the same wall and spend another full retry
 * budget): the person has to act (stale build, signed out), or the connection / server / limiter is the problem and the
 * item's own retries already ran out. Any other failure belongs to that one item (moderation, too large, a file that
 * can't be read), so the rest go on.
 */
export function shouldStopBatch(code: string): boolean {
  return (
    needsPersonToAct(code) ||
    code === "network" ||
    code === "offline" ||
    code === "timeout" ||
    code === "server_error" ||
    code === "rate_limited"
  );
}

export type BatchItemOutcome = { id: string; ok: true } | { id: string; ok: false; code: string };

export type BatchSummary = {
  /** Ids that posted, in the order they were tried. */
  posted: string[];
  /** Ids that were tried and failed, with why. */
  failed: { id: string; code: string }[];
  /** Ids never tried because the run stopped (see shouldStopBatch). */
  notTried: string[];
};

/** What happened to each id of `order` after a run that tried `outcomes` in order. */
export function summarizeBatch(order: readonly string[], outcomes: readonly BatchItemOutcome[]): BatchSummary {
  const tried = new Set(outcomes.map((o) => o.id));
  return {
    posted: outcomes.filter((o) => o.ok).map((o) => o.id),
    failed: outcomes.flatMap((o) => (o.ok ? [] : [{ id: o.id, code: o.code }])),
    notTried: order.filter((id) => !tried.has(id)),
  };
}
