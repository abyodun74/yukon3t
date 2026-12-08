// Two FAQ answers (what-are-gifts-can-i-use, y3t-coins) say where coins come from. While the web coin store is closed
// that is "granted by YuKon3t, can't be bought"; once it is open to everyone (coinStorePubliclyOpen) that sentence would be
// false, and the app must not say anything about buying where the native apps can read it, so it is simply left out.
// In the translations the sentence sits between ⟦ and ⟧ (content/*-5.ts); the English page does the same with JSX.
// This turns an answer into the right text for the current state. Pure; tested in coin-faq.test.ts.

// A second pair, ⟪ ⟫, marks text that is only true once the store is open (the what-yukon3t-sells entry says coins are
// sold): kept when open, removed while closed. The pairs never nest.

const SPAN = /⟦[^⟧]*⟧/g;
const OPEN_SPAN = /⟪[^⟫]*⟫/g;
const MARKS = /[⟦⟧]/g;
const OPEN_MARKS = /[⟪⟫]/g;

export function resolveCoinOrigin(answer: string, storeOpen: boolean): string {
  return storeOpen
    ? answer.replace(SPAN, "").replace(OPEN_MARKS, "")
    : answer.replace(OPEN_SPAN, "").replace(MARKS, "");
}
