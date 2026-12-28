import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isCronAuthorized } from "@/lib/cron-auth";
import { sendEmail } from "@/lib/email";
import { captureError } from "@/lib/error-tracking";
import { buildCertAlert, checkAllCerts } from "@/lib/cert-expiry";

/**
 * Daily (netlify/functions/cert-expiry.mts): emails every admin when either host's certificate for yukon3t.com is
 * within 14 days of expiry or already wrong, and on the dated reminders in src/lib/cert-expiry.ts.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const statuses = await checkAllCerts();
  const alert = buildCertAlert(statuses, new Date());
  if (!alert) return NextResponse.json({ error: null, sent: 0, statuses });

  const admins = await prisma.user.findMany({ where: { isAdmin: true }, select: { email: true } });
  const html = `${alert.lines.map((line) => `<p>${line.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</p>`).join("")}<p><a href="https://yukon3t.netlify.app/admin/system">System status</a></p>`;

  let sent = 0;
  for (const admin of admins) {
    if (!admin.email) continue;
    const result = await sendEmail({ to: admin.email, subject: alert.subject, html });
    if (result.ok) sent++;
  }
  if (sent === 0) {
    captureError(new Error(`Certificate alert reached no admin: ${alert.subject}`));
    return NextResponse.json({ error: "not_sent", statuses }, { status: 500 });
  }

  return NextResponse.json({ error: null, sent, statuses });
}
