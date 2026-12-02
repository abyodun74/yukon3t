import { describe, expect, it } from "vitest";
import { DEAL_CLOCK_TOLERANCE_MS, checkDealTicket, dealTicketSecret, issueDealTicket } from "@/lib/games/deal-ticket";
import { DEAL_TICKET_MAX_AGE_MS, minPlayMs } from "@/lib/games/deals";

// A deal's ticket (deal-ticket.ts): stateless, signed and encrypted with the server secret under its own salt; checked
// for the same person, game and deal, an age within DEAL_TICKET_MAX_AGE_MS, and the plausibility floor.

const SECRET = "unit-test-secret-for-deal-tickets-0123456789";
const NOW = 1_800_000_000_000;
const claims = { userId: "u1", game: "merge" as const, dealId: "i07" };
const expected = { ...claims, steps: 100 };

describe("deal tickets", () => {
  it("say ok only once the floor (less the clock allowance) has passed, and expire after a week", async () => {
    const ticket = await issueDealTicket(SECRET, { ...claims, issuedAt: NOW });
    const floor = minPlayMs("merge", 100);
    expect(floor).toBe(3000 + 100 * 150);
    expect(await checkDealTicket(ticket, SECRET, expected, NOW)).toBe("too_fast");
    expect(await checkDealTicket(ticket, SECRET, expected, NOW + floor - DEAL_CLOCK_TOLERANCE_MS - 1)).toBe("too_fast");
    expect(await checkDealTicket(ticket, SECRET, expected, NOW + floor - DEAL_CLOCK_TOLERANCE_MS)).toBe("ok");
    expect(await checkDealTicket(ticket, SECRET, expected, NOW + DEAL_TICKET_MAX_AGE_MS)).toBe("ok");
    expect(await checkDealTicket(ticket, SECRET, expected, NOW + DEAL_TICKET_MAX_AGE_MS + 1)).toBe("expired");
  });

  it("are bound to the person, game and deal, the secret, and an issue time not in the future", async () => {
    const ticket = await issueDealTicket(SECRET, { ...claims, issuedAt: NOW });
    const later = NOW + 60 * 60 * 1000;
    expect(await checkDealTicket(ticket, SECRET, { ...expected, userId: "u2" }, later)).toBe("bad");
    expect(await checkDealTicket(ticket, SECRET, { ...expected, game: "memory" }, later)).toBe("bad");
    expect(await checkDealTicket(ticket, SECRET, { ...expected, dealId: "i08" }, later)).toBe("bad");
    expect(await checkDealTicket(ticket, `${SECRET}x`, expected, later)).toBe("bad");
    expect(await checkDealTicket("", SECRET, expected, later)).toBe("bad");
    expect(await checkDealTicket(ticket, SECRET, expected, NOW - DEAL_CLOCK_TOLERANCE_MS - 1)).toBe("bad");
  });

  it("don't show their claims to the browser, and need the server secret to be set", async () => {
    const ticket = await issueDealTicket(SECRET, { ...claims, issuedAt: NOW });
    const visible = ticket
      .split(".")
      .map((part) => {
        try {
          return Buffer.from(part, "base64url").toString("utf8");
        } catch {
          return "";
        }
      })
      .join(" ");
    expect(visible).not.toContain("i07");
    expect(visible).not.toContain(String(NOW));
    const saved = process.env.AUTH_SECRET;
    try {
      delete process.env.AUTH_SECRET;
      expect(() => dealTicketSecret()).toThrow();
      process.env.AUTH_SECRET = SECRET;
      expect(dealTicketSecret()).toBe(SECRET);
    } finally {
      if (saved === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = saved;
    }
  });
});
