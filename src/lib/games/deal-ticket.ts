import { decode, encode } from "next-auth/jwt";
import { DEAL_TICKET_MAX_AGE_MS, minPlayMs, type DealtGame } from "@/lib/games/deals";

// The ticket a Memory Pairs or Merge deal is handed out with (server-only: only actions/games.ts and app/games/page.tsx
// import it; games-guards.test.ts checks). Stateless, so no schema change: the same signed-token pattern as the
// hidden-chats unlock cookie (hidden-unlock-token.ts), an Auth.js-encoded token under its own salt, so it can never be
// swapped with a session cookie or any other signed token this app issues. It holds who it was issued to, the game,
// the deal and when (milliseconds); the browser keeps it (opaque, in its saved game) and sends it back with the
// finished game. A check needs: an untampered ticket, issued to this same person for this same game and deal, no
// older than DEAL_TICKET_MAX_AGE_MS, and at least minPlayMs(game, steps) since it was issued (allowing
// DEAL_CLOCK_TOLERANCE_MS for clocks of different servers). This raises the cost of a fabricated clear (it has to wait
// out the floor); it does not prevent one. Tests: deal-ticket.test.ts, actions/games-phase2.test.ts.

export const DEAL_TICKET_SALT = "yukon3t.games.deal-ticket";

/** Allowed difference between the clocks of the server that issued a ticket and the one checking it. */
export const DEAL_CLOCK_TOLERANCE_MS = 1000;

export type DealTicketClaims = { userId: string; game: DealtGame; dealId: string; issuedAt?: number };

export type DealTicketCheck = "ok" | "bad" | "expired" | "too_fast";

export function dealTicketSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return secret;
}

export function issueDealTicket(secret: string, claims: DealTicketClaims): Promise<string> {
  return encode({
    token: { sub: claims.userId, game: claims.game, dealId: claims.dealId, issuedAt: claims.issuedAt ?? Date.now() },
    secret,
    salt: DEAL_TICKET_SALT,
    maxAge: Math.ceil(DEAL_TICKET_MAX_AGE_MS / 1000),
  });
}

/** Checks a ticket sent back with a finished game of `steps` flips or moves. */
export async function checkDealTicket(
  ticket: string,
  secret: string,
  expected: { userId: string; game: DealtGame; dealId: string; steps: number },
  now: number = Date.now(),
): Promise<DealTicketCheck> {
  let payload: Record<string, unknown> | null;
  try {
    payload = (await decode({ token: ticket, secret, salt: DEAL_TICKET_SALT })) as Record<string, unknown> | null;
  } catch {
    return "bad";
  }
  if (!payload) return "bad";
  if (payload.sub !== expected.userId || payload.game !== expected.game || payload.dealId !== expected.dealId) return "bad";
  const issuedAt = payload.issuedAt;
  if (typeof issuedAt !== "number" || !Number.isFinite(issuedAt) || issuedAt > now + DEAL_CLOCK_TOLERANCE_MS) return "bad";
  if (now - issuedAt > DEAL_TICKET_MAX_AGE_MS) return "expired";
  if (now - issuedAt + DEAL_CLOCK_TOLERANCE_MS < minPlayMs(expected.game, expected.steps)) return "too_fast";
  return "ok";
}
