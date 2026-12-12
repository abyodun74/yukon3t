// Netlify Scheduled Function — has no route/UI of its own, it just pings the
// real Next.js route handler (src/app/api/cron/reconcile-coin-purchases/route.ts)
// on a timer. Same thin-fetch pattern as sweep-stuck-gift-purchases.mts, for the
// same reason (this file is bundled separately from the Next.js build, so it
// avoids `@/`-aliased imports entirely).
async function handler() {
  const baseUrl = process.env.URL ?? process.env.NEXT_PUBLIC_APP_URL;
  const secret = process.env.CRON_SECRET;

  if (!baseUrl || !secret) {
    console.error("reconcile-coin-purchases: missing URL or CRON_SECRET, skipping run");
    return new Response("not_configured", { status: 200 });
  }

  const res = await fetch(`${baseUrl}/api/cron/reconcile-coin-purchases`, {
    headers: { Authorization: `Bearer ${secret}` },
  });
  const body = await res.text();
  console.log(`reconcile-coin-purchases: ${res.status} ${body}`);

  return new Response(body, { status: 200 });
}

export default handler;

export const config = {
  // Every 10 minutes. Alert-only check for coin purchases paid at Stripe but
  // still PENDING here (a missing webhook); never credits anything. Answers
  // skipped (no Stripe call) while the coin store is off or nothing is pending.
  schedule: "*/10 * * * *",
};
