// Certificate expiry alerts. The 2026-12-27 outage was an expired certificate that nothing warned about: the
// Route53 health check does not validate certificates, so failover never triggered. Both hosts are checked directly
// by IP, because only one of them serves yukon3t.com at a time and the standby can expire unnoticed.
import { connect, checkServerIdentity } from "node:tls";

export const CERT_HOSTNAME = "yukon3t.com";

export const CERT_TARGETS = [
  { name: "Netlify (main host)", ip: "18.208.88.157" },
  { name: "Netlify (main host, second address)", ip: "98.84.224.111" },
  { name: "Vercel (backup host)", ip: "76.76.21.21" },
] as const;

/** Both hosts renew about 30 days ahead, so anything at or under this means renewal has already failed. */
export const CERT_WARN_DAYS = 14;
export const CERT_URGENT_DAYS = 7;

/** One-off reminders the owner asked for, as UTC dates. */
export const DATED_REMINDERS: Record<string, string> = {
  "2027-01-08": "Vercel certificate: one week until the 15 January check. Confirm it was renewed (vercel certs ls).",
  "2027-01-15": "Vercel certificate: check today that it was renewed (vercel certs ls). Its verification record for yukon3t.com goes in Netlify DNS; remove it after issuing.",
  "2027-03-01": "Netlify certificate: check that it renewed automatically (Netlify > Domain management > HTTPS). It expires 27 March if it did not.",
  "2027-03-13": "Netlify and Vercel certificates both expire 27 March. Confirm both now show a later date.",
};

export type CertStatus = {
  name: string;
  ip: string;
  daysLeft: number | null;
  validTo: string | null;
  problem: string | null;
};

export function daysUntil(validTo: Date, now: Date) {
  return Math.floor((validTo.getTime() - now.getTime()) / 86_400_000);
}

export function certLevel(status: CertStatus): "ok" | "warning" | "urgent" {
  if (status.problem || status.daysLeft === null || status.daysLeft <= CERT_URGENT_DAYS) return "urgent";
  return status.daysLeft <= CERT_WARN_DAYS ? "warning" : "ok";
}

/** What today's email should say, or null when there is nothing to send. */
export function buildCertAlert(statuses: CertStatus[], now: Date) {
  const failing = statuses.filter((s) => certLevel(s) !== "ok");
  const reminder = DATED_REMINDERS[now.toISOString().slice(0, 10)];
  if (failing.length === 0 && !reminder) return null;

  const lines = failing.map((s) =>
    s.problem
      ? `${s.name} [${s.ip}]: ${s.problem}`
      : `${s.name} [${s.ip}]: certificate expires in ${s.daysLeft} day(s), on ${s.validTo}.`,
  );
  if (reminder) lines.push(reminder);

  const urgent = failing.some((s) => certLevel(s) === "urgent");
  const subject = failing.length
    ? `${urgent ? "URGENT" : "Warning"}: ${CERT_HOSTNAME} certificate needs attention`
    : `Reminder: ${CERT_HOSTNAME} certificate check`;
  return { subject, lines };
}

export function checkCert(target: { name: string; ip: string }, now = new Date()): Promise<CertStatus> {
  return new Promise((resolve) => {
    const failed = (problem: string) => resolve({ ...target, daysLeft: null, validTo: null, problem });
    // rejectUnauthorized is off so an already-expired or wrong certificate can still be read and reported.
    const socket = connect({ host: target.ip, port: 443, servername: CERT_HOSTNAME, rejectUnauthorized: false }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      if (!cert?.valid_to) return failed("no certificate was served.");
      const validTo = new Date(cert.valid_to);
      const wrongName = checkServerIdentity(CERT_HOSTNAME, cert);
      resolve({
        ...target,
        daysLeft: daysUntil(validTo, now),
        validTo: validTo.toISOString().slice(0, 10),
        problem: wrongName
          ? `is serving a certificate for a different name, so browsers block ${CERT_HOSTNAME}.`
          : validTo <= now
            ? "the certificate has expired."
            : null,
      });
    });
    socket.setTimeout(8000, () => {
      socket.destroy();
      failed("did not answer within 8 seconds.");
    });
    socket.on("error", (err) => failed(`could not be checked (${err.message}).`));
  });
}

export function checkAllCerts() {
  return Promise.all(CERT_TARGETS.map((target) => checkCert(target)));
}
