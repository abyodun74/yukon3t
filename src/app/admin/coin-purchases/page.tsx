import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUserOrRedirect } from "@/lib/page-guards";
import { prisma } from "@/lib/prisma";
import {
  adminClawbackCoinShortfall,
  adminClearCoinStoreLock,
  adminRefundCoinPurchase,
  closeStaleCoinPurchasesAdmin,
  reconcileCoinPurchasesAdmin,
} from "@/app/actions/coin-purchases-admin";
import { coinStoreMode, effectiveCoinStoreMode, giftsOpenToEveryone } from "@/lib/coin-store";
import { formatCoinPackPrice } from "@/lib/coin-packs";

// Web coin store: purchases, shortfalls, locked accounts and the manual refund / clawback / unlock buttons. Admin pages
// stay English. Revenue here is money (amountMinor), never the coin ledger's GRANT / SPEND / REFUND rows.

const MESSAGES: Record<string, string> = {
  invalid: "Something was wrong with the request.",
  not_found: "No such purchase.",
  no_payment: "That purchase has no recorded payment to refund.",
  dispute_pending: "That purchase is under dispute and was never credited: the dispute's outcome decides it. Nothing was refunded.",
  not_refundable: "Only a PAID, DISPUTED or REFUND_PENDING purchase can be refunded.",
  stripe: "Stripe did not refund it (see Sentry). Nothing was changed.",
  nothing_owed: "Nothing is owed on that purchase.",
  not_locked: "That account is not locked.",
  stale_failed: "Closing stale purchases stopped on an error (see Sentry). Anything already closed stays closed; try again.",
  reconcile_failed: "The Stripe check stopped on an error (see Sentry). Nothing was changed; try again.",
};

const RECONCILE_SKIPPED: Record<string, string> = {
  store_off: "COIN_STORE is off, so Stripe was not asked.",
  not_configured: "STRIPE_SECRET_KEY is not set, so Stripe was not asked.",
  nothing_pending: "No pending purchase between 15 minutes and 7 days old, so Stripe was not asked.",
};

/** The action's `uncredited` list ("<purchase id>:<age in minutes>,..."); anything malformed is dropped, at most 20. */
function parseUncredited(v: string | undefined): Array<{ id: string; ageMinutes: number }> {
  if (!v) return [];
  return v
    .split(",")
    .slice(0, 20)
    .map((part) => /^([A-Za-z0-9_-]{1,64}):(\d{1,7})$/.exec(part))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ id: m[1], ageMinutes: Number(m[2]) }));
}

const ageLabel = (minutes: number) =>
  minutes < 120 ? `${minutes} min` : minutes < 48 * 60 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 1440)} days`;

const count = (v: string | undefined) => (v && /^\d+$/.test(v) ? Number(v) : 0);

export default async function AdminCoinPurchasesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await getSessionUserOrRedirect();
  if (!user.isAdmin) redirect("/discover");
  const params = await searchParams;

  const [purchases, shortfalls, locked, refundsNeeded] = await Promise.all([
    prisma.coinPurchase.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        packId: true,
        coins: true,
        amountMinor: true,
        status: true,
        createdAt: true,
        clawedBackCoins: true,
        shortfallCoins: true,
        stripePaymentIntentId: true,
        user: { select: { id: true, username: true, name: true, coinStoreBlocked: true } },
      },
    }),
    prisma.coinPurchase.findMany({
      where: { shortfallCoins: { gt: 0 } },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { id: true, shortfallCoins: true, user: { select: { id: true, username: true, name: true } } },
    }),
    prisma.user.findMany({ where: { coinStoreBlocked: true }, take: 50, select: { id: true, username: true, name: true } }),
    prisma.coinPurchase.findMany({
      where: { status: "REFUND_PENDING" },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { id: true, coins: true, amountMinor: true, stripePaymentIntentId: true, createdAt: true, user: { select: { username: true, name: true } } },
    }),
  ]);
  const mode = coinStoreMode();
  const uncredited = parseUncredited(params.uncredited);
  const label = (u: { username: string | null; name: string | null } | null) => (u ? (u.username ? `@${u.username}` : (u.name ?? "an account")) : "a deleted account");

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <Link href="/admin/coins" className="text-xs text-accent hover:underline">
        Y3T Coins
      </Link>
      <h1 className="mt-1 text-xl font-semibold">Coin purchases</h1>
      <p className="mt-2 text-sm text-foreground-soft">
        Switch COIN_STORE is <b>{mode}</b>; effective now: <b>{effectiveCoinStoreMode(mode, giftsOpenToEveryone())}</b> (
        &quot;all&quot; acts as &quot;admin&quot; until gifts are open to everyone). Every sale is final except where the law requires;
        refunds are made here by an admin. A refund takes the coins back (never below zero; what was already spent is the shortfall).
        It does not take back a gift the coins already paid for.
      </p>

      {(params.refunded || params.clawed || params.unlocked) && (
        <p role="status" className="mt-4 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-success">
          {params.refunded ? `Refunded.${params.shortfall ? ` Shortfall: ${params.shortfall} coins were already spent.` : ""}` : ""}
          {params.clawed ? `Took ${params.clawed} coins; ${params.remaining ?? 0} still owed.` : ""}
          {params.unlocked ? "Lock cleared." : ""}
        </p>
      )}
      {params.stale && (
        <p role="status" className="mt-4 rounded-lg border border-line bg-surface px-3 py-2 text-sm">
          Looked at {count(params.examined)} stale pending purchase(s): closed {count(params.closed)} as FAILED; left alone{" "}
          {count(params.paid)} because Stripe says they were paid (see Sentry: the webhook must credit them), {count(params.unreachable)}{" "}
          because Stripe could not be reached, {count(params.recent)} unknown to Stripe but less than a day old
          {count(params.changed) > 0 ? `, ${count(params.changed)} changed meanwhile` : ""}.
        </p>
      )}
      {params.reconcile && (
        <div role="status" className="mt-4 rounded-lg border border-line bg-surface px-3 py-2 text-sm">
          {params.skipped ? (
            <p>Stripe check skipped: {RECONCILE_SKIPPED[params.skipped] ?? "nothing to check."}</p>
          ) : (
            <>
              <p>
                Checked {count(params.checked)} pending purchase(s) at Stripe: <b>{uncredited.length} paid but not credited</b>,{" "}
                {count(params.open)} still open, {count(params.expired)} expired
                {count(params.unpaid) > 0 ? `, ${count(params.unpaid)} complete but still paying` : ""}
                {count(params.notfound) > 0 ? `, ${count(params.notfound)} unknown to Stripe` : ""}
                {count(params.unreachable) > 0 ? `, ${count(params.unreachable)} Stripe could not answer` : ""}
                {count(params.meanwhile) > 0 ? `, ${count(params.meanwhile)} credited meanwhile` : ""}. Nothing was changed.
              </p>
              {uncredited.length > 0 && (
                <>
                  <p className="mt-2 text-danger">
                    Paid at Stripe but still PENDING here (the webhook did not credit them; each is in Sentry). Check the webhook
                    endpoint and redeliver the event from the Stripe dashboard: that credits it. Do not credit by hand.
                  </p>
                  <ul className="mt-1 list-disc pl-5 text-xs">
                    {uncredited.map((p) => (
                      <li key={p.id}>
                        {p.id}, started {ageLabel(p.ageMinutes)} ago
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </div>
      )}
      {params.error && (
        <p role="alert" className="mt-4 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-danger">
          {MESSAGES[params.error] ?? "Something went wrong."}
        </p>
      )}

      <h2 className="mt-8 text-sm font-semibold">Refunds needed ({refundsNeeded.length})</h2>
      <p className="mt-1 text-xs text-foreground-soft">
        Paid but the coins could not be credited (balance cap, or the account is gone). The webhook refunds these itself and
        retries; anything listed here is a refund that has not gone through yet.
      </p>
      {refundsNeeded.length === 0 ? (
        <p className="mt-2 text-sm text-foreground-soft">None.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
          {refundsNeeded.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span>
                {formatCoinPackPrice(r.amountMinor)} for {r.coins.toLocaleString("en")} coins by {label(r.user)}
                <span className="block text-xs text-foreground-soft">
                  {r.id} {r.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC
                  {r.stripePaymentIntentId ? "" : ", NO PAYMENT RECORDED: refund it in Stripe by hand"}
                </span>
              </span>
              {r.stripePaymentIntentId && (
                <form action={adminRefundCoinPurchase}>
                  <input type="hidden" name="purchaseId" value={r.id} />
                  <label className="mr-2 text-xs text-foreground-soft">
                    <input type="checkbox" name="confirm" required className="mr-1" />
                    Confirm
                  </label>
                  <button type="submit" className="rounded-lg border border-line px-3 py-1.5 text-xs text-danger">
                    Refund
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}

      <h2 className="mt-8 text-sm font-semibold">Locked accounts ({locked.length})</h2>
      {locked.length === 0 ? (
        <p className="mt-2 text-sm text-foreground-soft">None.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
          {locked.map((u) => (
            <li key={u.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span>
                {label(u)} <span className="text-xs text-foreground-soft">{u.id}</span>
              </span>
              <form action={adminClearCoinStoreLock}>
                <input type="hidden" name="userId" value={u.id} />
                <button type="submit" className="rounded-lg border border-line px-3 py-1.5 text-xs">
                  Clear lock
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}

      <h2 className="mt-8 text-sm font-semibold">Shortfalls ({shortfalls.length})</h2>
      {shortfalls.length === 0 ? (
        <p className="mt-2 text-sm text-foreground-soft">None.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
          {shortfalls.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span>
                {label(s.user)}: {s.shortfallCoins.toLocaleString("en")} coins already spent
                <span className="block text-xs text-foreground-soft">{s.id}</span>
              </span>
              <form action={adminClawbackCoinShortfall}>
                <input type="hidden" name="purchaseId" value={s.id} />
                <button type="submit" className="rounded-lg border border-line px-3 py-1.5 text-xs">
                  Take what is available
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}

      <h2 className="mt-8 text-sm font-semibold">Recent purchases</h2>
      <form action={closeStaleCoinPurchasesAdmin} className="mt-2 flex flex-wrap items-center gap-2">
        <button type="submit" className="rounded-lg border border-line px-3 py-1.5 text-xs">
          Close stale pending purchases
        </button>
        <span className="text-xs text-foreground-soft">
          PENDING for over an hour (the Checkout ran out). Stripe is asked first; a paid one is never closed. Up to 25 per click.
        </span>
      </form>
      <form action={reconcileCoinPurchasesAdmin} className="mt-2 flex flex-wrap items-center gap-2">
        <button type="submit" className="rounded-lg border border-line px-3 py-1.5 text-xs">
          Check Stripe for unpaid-looking orders
        </button>
        <span className="text-xs text-foreground-soft">
          Asks Stripe about PENDING purchases 15 minutes to 7 days old and lists any paid but not credited. Changes nothing. Up to 20
          per click; also runs every 10 minutes.
        </span>
      </form>
      {purchases.length === 0 ? (
        <p className="mt-2 text-sm text-foreground-soft">No purchases yet.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
          {purchases.map((p) => (
            <li key={p.id} className="px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span>
                  <span className="font-medium">{p.coins.toLocaleString("en")}</span> coins, {formatCoinPackPrice(p.amountMinor)} ({p.packId}) by {label(p.user)}
                  <span className="block text-xs text-foreground-soft">
                    {p.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC, {p.status}
                    {p.clawedBackCoins > 0 ? `, ${p.clawedBackCoins} clawed back` : ""}
                    {p.shortfallCoins > 0 ? `, shortfall ${p.shortfallCoins}` : ""}
                    {p.user?.coinStoreBlocked ? ", account locked" : ""}
                  </span>
                </span>
                {(p.status === "PAID" || p.status === "DISPUTED" || p.status === "REFUND_PENDING") && p.stripePaymentIntentId && (
                  <form action={adminRefundCoinPurchase}>
                    <input type="hidden" name="purchaseId" value={p.id} />
                    <label className="mr-2 text-xs text-foreground-soft">
                      <input type="checkbox" name="confirm" required className="mr-1" />
                      Confirm
                    </label>
                    <button type="submit" className="rounded-lg border border-line px-3 py-1.5 text-xs text-danger">
                      Refund
                    </button>
                  </form>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
