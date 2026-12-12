/**
 * The gifts rollout switch, GIFTS_OPEN = admin | all (server-read; CLAUDE.md "Gifts open to everyone (GIFTS_OPEN)"). It
 * decides who giftsEnabledFor (src/lib/gifts.ts) lets in:
 *  - admin (default, also for an unset, empty or unknown value): site admins only, exactly as before the switch existed;
 *  - all:   every member (still never the guest preview identity). Every other rule stays as it is: the session's
 *           ACTIVE + verified checks in the actions, and every per-send rule in giftSendRefusal (age, blocks, the
 *           recipient's giftsFrom, the recipient's own status).
 * Set on BOTH Netlify and Vercel and redeploy (the FAQ reads it once per server instance).
 *
 * Opening gifts also lets COIN_STORE=all take effect (effectiveCoinStoreMode in coin-store.ts); COIN_STORE=admin is not
 * affected by this switch.
 *
 * A value other than the two is treated as `admin` and reported once per instance (a typo must never open gifts).
 */
export type GiftsOpenMode = "admin" | "all";

export function parseGiftsOpenMode(raw: string | null | undefined): { mode: GiftsOpenMode; valid: boolean } {
  if (raw === undefined || raw === null) return { mode: "admin", valid: true };
  const value = raw.trim().toLowerCase();
  if (value === "" || value === "admin") return { mode: "admin", valid: true };
  if (value === "all") return { mode: "all", valid: true };
  return { mode: "admin", valid: false };
}

let reportedInvalid = false;

/** The mode for this server instance (env read on every call, so tests and a redeploy see changes). */
export function giftsOpenMode(env: Record<string, string | undefined> = process.env): GiftsOpenMode {
  const parsed = parseGiftsOpenMode(env.GIFTS_OPEN);
  if (!parsed.valid && !reportedInvalid) {
    reportedInvalid = true;
    console.error("[gifts] GIFTS_OPEN has an unknown value; treating it as admin");
  }
  return parsed.mode;
}
