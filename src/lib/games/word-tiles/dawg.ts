// Word Tiles dictionary at run time (Games hub Phase 6), pure and client-safe: a DAWG (a minimal acyclic word graph:
// a trie whose identical endings are shared) held as one Uint32Array of edges, decoded from the committed text artefact
// (dictionary/en.generated.ts, written by scripts/build-word-tiles-dictionary.ts through dawg-build.ts). Both the
// server (move checks, the solo replay, the computer) and the Word Tiles screen (live hints, the computer in solo) use
// the same artefact, so they can never disagree about a word. Tests: dictionary.test.ts.
//
// Edge layout (one 32-bit number): bits 0-4 the letter's index in the language's alphabet (so an alphabet of up to 32
// letters fits; English uses 26), bit 5 "a word ends after this letter", bit 6 "last edge of its node", bits 7-31 the
// index of the child node's first edge (0 = no child: the root's edges start at 0 and nothing points back at the root).
// A node is a run of edges in letter order, ended by the edge with bit 6 set.
//
// Text format (one line, safe inside a JS string): per edge, its letter (lower case; UPPER case when a word ends there),
// then where its child is: nothing (no child), ">" (the child's edges follow straight after this node's last edge), or
// "{" + three digits of DAWG_DIGITS (the child's first edge index, base 64); then "." when it is the node's last edge.

export const DAWG_LETTER_MASK = 0x1f;
export const DAWG_TERMINAL = 0x20;
export const DAWG_LAST = 0x40;
export const DAWG_CHILD_SHIFT = 7;
export const DAWG_DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";
/** Three base-64 digits: the largest edge index the text format can point at. */
export const DAWG_MAX_POINTER = 64 ** 3 - 1;

export type Dawg = {
  /** Every edge, as described above. */
  edges: Uint32Array;
  /** The language's alphabet: letter index -> upper-case letter. */
  alphabet: string;
  /** Upper-case letter -> index, or -1. */
  indexOf: (letter: string) => number;
  /** Whether `word` (upper case, letters of the alphabet) is in the dictionary. */
  has: (word: string) => boolean;
  /** Number of words, as recorded by the artefact. */
  wordCount: number;
};

/** The edge index of `letter` (an index) out of node `node`, or -1. */
export function dawgEdge(edges: Uint32Array, node: number, letter: number): number {
  for (let i = node; ; i++) {
    const e = edges[i];
    const l = e & DAWG_LETTER_MASK;
    if (l === letter) return i;
    if (l > letter || e & DAWG_LAST) return -1;
  }
}

export function dawgChild(edge: number): number {
  return edge >>> DAWG_CHILD_SHIFT;
}

/** Decodes the text artefact into edges (two linear passes; throws on anything malformed). */
export function decodeDawgText(text: string, alphabetSize: number): Uint32Array {
  // First pass: count edges.
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if ((ch >= 97 && ch <= 122) || (ch >= 65 && ch <= 90)) count++;
    else if (ch === 123) i += 3; // "{" + three digits (which may be letters)
  }
  const edges = new Uint32Array(count);
  let edge = -1;
  const pendingNext: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch >= 97 && ch <= 122) {
      edge++;
      const letter = ch - 97;
      if (letter >= alphabetSize) throw new Error("word-tiles dictionary: letter outside the alphabet");
      edges[edge] = letter;
    } else if (ch >= 65 && ch <= 90) {
      edge++;
      const letter = ch - 65;
      if (letter >= alphabetSize) throw new Error("word-tiles dictionary: letter outside the alphabet");
      edges[edge] = letter | DAWG_TERMINAL;
    } else if (ch === 62 /* > */) {
      pendingNext.push(edge);
    } else if (ch === 123 /* { */) {
      let v = 0;
      for (let k = 1; k <= 3; k++) {
        const d = DAWG_DIGITS.indexOf(text[i + k]);
        if (d < 0) throw new Error("word-tiles dictionary: bad pointer");
        v = v * 64 + d;
      }
      if (v <= 0 || v >= count) throw new Error("word-tiles dictionary: pointer out of range");
      edges[edge] |= v << DAWG_CHILD_SHIFT;
      i += 3;
    } else if (ch === 46 /* . */) {
      edges[edge] |= DAWG_LAST;
      for (const e of pendingNext) edges[e] |= (edge + 1) << DAWG_CHILD_SHIFT;
      pendingNext.length = 0;
    } else {
      throw new Error("word-tiles dictionary: unexpected character");
    }
  }
  if (pendingNext.length > 0 || (count > 0 && !(edges[count - 1] & DAWG_LAST))) throw new Error("word-tiles dictionary: truncated");
  return edges;
}

/** A dictionary over `alphabet` (upper case, at most 32 letters) from the decoded edges. */
export function makeDawg(edges: Uint32Array, alphabet: string, wordCount: number): Dawg {
  const lookup = new Map<string, number>([...alphabet].map((ch, i) => [ch, i]));
  const indexOf = (letter: string) => lookup.get(letter) ?? -1;
  return {
    edges,
    alphabet,
    indexOf,
    wordCount,
    has(word: string) {
      if (word.length === 0 || edges.length === 0) return false;
      let node = 0;
      for (let i = 0; i < word.length; i++) {
        const letter = indexOf(word[i]);
        if (letter < 0 || (i > 0 && node === 0)) return false;
        const e = dawgEdge(edges, node, letter);
        if (e < 0) return false;
        if (i === word.length - 1) return (edges[e] & DAWG_TERMINAL) !== 0;
        node = dawgChild(edges[e]);
      }
      return false;
    },
  };
}

/** Every word in the dictionary, in alphabetical order (tests and the artefact check). */
export function dawgWords(dawg: Pick<Dawg, "edges" | "alphabet">): string[] {
  const out: string[] = [];
  const { edges, alphabet } = dawg;
  if (edges.length === 0) return out;
  const walk = (node: number, prefix: string) => {
    for (let i = node; ; i++) {
      const e = edges[i];
      const word = prefix + alphabet[e & DAWG_LETTER_MASK];
      if (e & DAWG_TERMINAL) out.push(word);
      const child = dawgChild(e);
      if (child) walk(child, word);
      if (e & DAWG_LAST) break;
    }
  };
  walk(0, "");
  return out;
}
