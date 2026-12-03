// Builds the Word Tiles dictionary artefact (dawg.ts describes the format), pure: used by
// scripts/build-word-tiles-dictionary.ts (from the downloaded word list), by dictionary.test.ts (a fresh build from the
// committed artefact's own words must give exactly the committed text) and by tests that need a small dictionary. Not
// imported by any page or action: the app only ever decodes the committed artefact.
//
// Construction: sorted words are added one by one into a minimal automaton (Daciuk, Mihov, Watson and Watson's
// incremental algorithm for sorted input: when a word is added, the part of the previous word that is no longer shared is
// either replaced by an identical node already registered or registered itself), then laid out depth first with each
// node's edges in letter order, which makes many child pointers implicit (">") and the text compress well.

import { DAWG_DIGITS, DAWG_MAX_POINTER } from "@/lib/games/word-tiles/dawg";

type BuildNode = { final: boolean; letters: number[]; children: BuildNode[]; id: number };

/**
 * Words a language's dictionary keeps: only letters of its alphabet (given in upper case), `min`..`max` long, upper
 * cased, sorted, without duplicates.
 */
export function filterWords(words: Iterable<string>, alphabet: string, min: number, max: number): string[] {
  const allowed = new Set(alphabet);
  const out = new Set<string>();
  for (const raw of words) {
    const word = raw.trim().toUpperCase();
    if (word.length < min || word.length > max) continue;
    if ([...word].every((ch) => allowed.has(ch))) out.add(word);
  }
  return [...out].sort(byAlphabet(alphabet));
}

/** Sorts by the alphabet's own order (for English, plain A-Z). */
export function byAlphabet(alphabet: string) {
  const rank = new Map([...alphabet].map((ch, i) => [ch, i]));
  return (a: string, b: string) => {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const d = rank.get(a[i])! - rank.get(b[i])!;
      if (d !== 0) return d;
    }
    return a.length - b.length;
  };
}

/** The text artefact for `words` (already filtered and sorted in alphabet order). */
export function buildDawgText(words: readonly string[], alphabet: string): string {
  const rank = new Map([...alphabet].map((ch, i) => [ch, i]));
  let nextId = 0;
  const mk = (): BuildNode => ({ final: false, letters: [], children: [], id: nextId++ });
  const root = mk();
  const register = new Map<string, BuildNode>();
  const signature = (n: BuildNode) => `${n.final ? 1 : 0}${n.letters.map((l, i) => `,${l}:${n.children[i].id}`).join("")}`;

  const replaceOrRegister = (n: BuildNode) => {
    const k = n.children.length - 1;
    const child = n.children[k];
    if (child.children.length > 0) replaceOrRegister(child);
    const sig = signature(child);
    const existing = register.get(sig);
    if (existing) n.children[k] = existing;
    else register.set(sig, child);
  };

  let previous = "";
  for (const word of words) {
    if (previous && byAlphabet(alphabet)(previous, word) >= 0) throw new Error("buildDawgText: words must be sorted and unique");
    previous = word;
    let n = root;
    let i = 0;
    while (i < word.length) {
      const l = rank.get(word[i]);
      if (l === undefined) throw new Error("buildDawgText: letter outside the alphabet");
      const k = n.letters.length - 1;
      if (k >= 0 && n.letters[k] === l) {
        n = n.children[k];
        i++;
      } else break;
    }
    if (n.children.length > 0) replaceOrRegister(n);
    for (; i < word.length; i++) {
      const m = mk();
      n.letters.push(rank.get(word[i])!);
      n.children.push(m);
      n = m;
    }
    n.final = true;
  }
  if (root.children.length > 0) replaceOrRegister(root);

  // Depth-first layout: each node gets the index of its first edge.
  const order: BuildNode[] = [];
  const seen = new Set<BuildNode>();
  const stack: BuildNode[] = [root];
  // Iterative pre-order (children pushed in reverse so the first letter is visited first).
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    if (n.children.length > 0 || n === root) order.push(n);
    for (let k = n.children.length - 1; k >= 0; k--) if (!seen.has(n.children[k])) stack.push(n.children[k]);
  }
  const start = new Map<BuildNode, number>();
  let edgeCount = 0;
  for (const n of order) {
    start.set(n, edgeCount);
    edgeCount += n.letters.length;
  }
  if (edgeCount - 1 > DAWG_MAX_POINTER) throw new Error("buildDawgText: too many edges for three-digit pointers");

  const parts: string[] = [];
  for (let oi = 0; oi < order.length; oi++) {
    const n = order[oi];
    const after = start.get(n)! + n.letters.length;
    for (let k = 0; k < n.letters.length; k++) {
      const child = n.children[k];
      // The letter's INDEX as a..z (A..Z when a word ends here), so this text format holds alphabets of up to 26
      // letters whatever their script; a larger alphabet needs a new format (the edges themselves allow 32).
      let part = String.fromCharCode((child.final ? 65 : 97) + n.letters[k]);
      if (child.children.length > 0) {
        const target = start.get(child)!;
        if (target === after) part += ">";
        else {
          let v = target;
          let digits = "";
          for (let d = 0; d < 3; d++) {
            digits = DAWG_DIGITS[v % 64] + digits;
            v = Math.floor(v / 64);
          }
          part += `{${digits}`;
        }
      }
      if (k === n.letters.length - 1) part += ".";
      parts.push(part);
    }
  }
  return parts.join("");
}
