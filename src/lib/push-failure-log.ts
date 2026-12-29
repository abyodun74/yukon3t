// Push sends are best-effort and used to fail without a trace, so "I didn't get the notification" could not be
// diagnosed. This logs which error codes came back and how often: never a token, a recipient or the message text.

type MulticastResult = { responses?: { success: boolean; error?: { code?: string } }[] } | null | undefined;

export function failureCounts(result: MulticastResult): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const response of result?.responses ?? []) {
    if (response.success) continue;
    const code = response.error?.code ?? "unknown";
    counts[code] = (counts[code] ?? 0) + 1;
  }
  return counts;
}

export function logFcmFailures(kind: string, result: MulticastResult) {
  const counts = failureCounts(result);
  if (Object.keys(counts).length > 0) console.error(`[fcm] ${kind} send failures ${JSON.stringify(counts)}`);
}

/** A whole send that threw (bad credentials, network): the error's code or name only. */
export function logPushError(channel: "fcm" | "push", kind: string, err: unknown) {
  const e = err as { code?: string; statusCode?: number; name?: string } | null;
  console.error(`[${channel}] ${kind} send failed: ${e?.code ?? e?.statusCode ?? e?.name ?? "unknown"}`);
}
