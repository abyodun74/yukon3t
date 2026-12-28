// Netlify Scheduled Function: pings src/app/api/cron/cert-expiry. Unlike the other cron functions it calls the
// netlify.app address, not process.env.URL: a broken yukon3t.com certificate is exactly what this must report.
async function handler() {
  const secret = process.env.CRON_SECRET;

  if (!secret) {
    console.error("cert-expiry: missing CRON_SECRET, skipping run");
    return new Response("not_configured", { status: 200 });
  }

  const res = await fetch("https://yukon3t.netlify.app/api/cron/cert-expiry", {
    headers: { Authorization: `Bearer ${secret}` },
  });
  const body = await res.text();
  console.log(`cert-expiry: ${res.status} ${body}`);

  return new Response(body, { status: 200 });
}

export default handler;

export const config = {
  schedule: "0 13 * * *",
};
