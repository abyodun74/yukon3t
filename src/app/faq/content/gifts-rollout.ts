// The FAQ answer what-are-gifts-can-i-use says whether gifts are open. While the GIFTS_OPEN switch is off (admin, the
// default) it says gifts are rolling out gradually and may not be visible yet; once gifts are open to everyone
// (giftsOpenToEveryone, src/lib/coin-store.ts) that would be false, so it says they are open to every member instead.
// In the translations (content/*-5.ts) the rollout sentence sits between ⦃ and ⦄ (kept only while gifts are NOT open)
// and the open sentence between ⦅ and ⦆ (kept only once they are); the English page does the same with JSX. These
// pairs are separate from the coin store's ⟦ ⟧ / ⟪ ⟫ (coin-origin.ts) and never nest with them. Pure; tested in
// gifts-rollout.test.ts.

const CLOSED_SPAN = /⦃[^⦄]*⦄/g;
const OPEN_SPAN = /⦅[^⦆]*⦆/g;
const CLOSED_MARKS = /[⦃⦄]/g;
const OPEN_MARKS = /[⦅⦆]/g;

export function resolveGiftsRollout(answer: string, giftsOpen: boolean): string {
  return giftsOpen
    ? answer.replace(CLOSED_SPAN, "").replace(OPEN_MARKS, "")
    : answer.replace(OPEN_SPAN, "").replace(CLOSED_MARKS, "");
}
