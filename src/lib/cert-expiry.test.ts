import { describe, expect, it } from "vitest";
import { buildCertAlert, certLevel, type CertStatus } from "./cert-expiry";

const status = (daysLeft: number, problem: string | null = null): CertStatus => ({
  name: "Host",
  ip: "192.0.2.1",
  daysLeft,
  validTo: "2027-03-27",
  problem,
});
const ORDINARY_DAY = new Date("2027-02-02T12:00:00Z");

describe("certificate expiry alerts", () => {
  it("warns from 14 days and is urgent from 7", () => {
    expect(certLevel(status(15))).toBe("ok");
    expect(certLevel(status(14))).toBe("warning");
    expect(certLevel(status(8))).toBe("warning");
    expect(certLevel(status(7))).toBe("urgent");
  });

  it("is urgent for a wrong certificate however long it lasts", () => {
    expect(certLevel(status(80, "wrong name"))).toBe("urgent");
  });

  it("sends nothing on an ordinary day with healthy certificates", () => {
    expect(buildCertAlert([status(60)], ORDINARY_DAY)).toBeNull();
  });

  it("sends the dated reminder even when certificates are healthy", () => {
    const alert = buildCertAlert([status(60)], new Date("2027-01-15T12:00:00Z"));
    expect(alert?.subject).toContain("Reminder");
    expect(alert?.lines).toHaveLength(1);
  });

  it("marks the subject by severity", () => {
    expect(buildCertAlert([status(14)], ORDINARY_DAY)?.subject).toContain("Warning");
    expect(buildCertAlert([status(14), status(3)], ORDINARY_DAY)?.subject).toContain("URGENT");
  });
});
