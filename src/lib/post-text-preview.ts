/*
 * The clamped preview of a long post's text, for every list that draws posts (Home, profile, Circle, search, a
 * repost's original). Pure and client-safe. A list renders only the preview (never the whole body) until the reader
 * taps "Show more", so a 30,000-character post costs about as much as a short one while it is collapsed.
 *
 * The cut never lands inside a token: it backs up to whitespace, so a URL, a #hashtag, an @mention, a word or an emoji
 * sequence (ZWJ families, flags, skin tones: none contain whitespace) is shown whole or not at all. Text with no
 * whitespace to back up to (Chinese or Japanese, one huge unbroken string) is cut at a grapheme boundary instead
 * (`Intl.Segmenter`, else not between the halves of a surrogate pair). A link is never cut in half either: a cut
 * through a URL moves before it, and a URL that starts the text and is longer than a real address is cut with
 * `plain: true`, which tells the caller to draw the preview without linkifying it (a half URL must not become a link).
 */

/** Plain text posts: characters shown before "Show more" (the same 400 the card has always used). */
export const FEED_TEXT_PREVIEW_CHARS = 400;
/** Plain text posts: lines shown before "Show more" (a poem of 30 short lines is not a 30-line card). */
export const FEED_TEXT_PREVIEW_LINES = 12;
/** Colored-background posts: characters rendered while collapsed (the box then clamps by lines on top of this). */
export const STYLED_FEED_PREVIEW_CHARS = 600;
/** Colored-background posts: lines rendered while collapsed. */
export const STYLED_FEED_PREVIEW_LINES = 20;
/** A URL starting the text is kept whole (the cut moves to its end) when it is no longer than this. */
const MAX_WHOLE_URL_CHARS = 2048;

export type TextPreview = {
  /** The text to draw: the whole text when it is short, else the cut (trailing whitespace removed, no ellipsis). */
  text: string;
  /** Whether anything was left out (the caller shows "…" and "Show more"). */
  truncated: boolean;
  /** True only when the cut had to go through a URL: draw `text` as plain text, with no link in it. */
  plain: boolean;
};

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"']+/gi;

function isWhitespace(ch: string): boolean {
  return /\s/.test(ch);
}

/** The largest cut position <= `limit` that does not split a grapheme cluster (or a surrogate pair). */
function graphemeSafeCut(text: string, limit: number): number {
  const Segmenter = (Intl as { Segmenter?: new (locale?: string, options?: { granularity: string }) => { segment(s: string): Iterable<{ index: number; segment: string }> } }).Segmenter;
  if (Segmenter) {
    const segmenter = new Segmenter(undefined, { granularity: "grapheme" });
    let end = 0;
    // A cluster (a ZWJ family is ~11 code units) can straddle the limit: look a little past it.
    for (const { index, segment } of segmenter.segment(text.slice(0, limit + 64))) {
      if (index + segment.length > limit) break;
      end = index + segment.length;
    }
    if (end > 0) return end;
  }
  const code = text.charCodeAt(limit - 1);
  const splitsPair = code >= 0xd800 && code <= 0xdbff;
  return splitsPair && limit > 1 ? limit - 1 : limit;
}

/**
 * The preview of `text`: the whole text when it has at most `maxChars` characters (and at most `maxLines` lines, when
 * given), else its first words. `maxChars` counts UTF-16 units, like the composer's counter.
 */
export function clampPostText(text: string, maxChars: number, maxLines?: number): TextPreview {
  const whole: TextPreview = { text, truncated: false, plain: false };
  if (!(maxChars >= 1)) return whole;

  // Line cap: the position of the newline that ends line `maxLines`.
  let lineCut = -1;
  if (maxLines && maxLines >= 1) {
    let at = -1;
    for (let i = 0; i < maxLines; i++) {
      at = text.indexOf("\n", at + 1);
      if (at === -1) break;
    }
    if (at !== -1) lineCut = at;
  }
  // Only a text over the character limit is cut by lines too: a short text with many paragraphs is never collapsed.
  if (text.length > maxChars && lineCut !== -1 && lineCut <= maxChars) {
    const head = text.slice(0, lineCut).trimEnd();
    if (head) return { text: head, truncated: true, plain: false };
  }
  if (text.length <= maxChars) return whole;

  // Soft cut: whitespace at or before the limit, so no token is split.
  let cut = isWhitespace(text[maxChars]) ? maxChars : -1;
  if (cut === -1) {
    for (let i = maxChars - 1; i > 0; i--) {
      if (isWhitespace(text[i])) {
        cut = i;
        break;
      }
    }
  }
  // A tiny head followed by one huge unbroken run ("Hi " + 30k of CJK) would preview as "Hi": cut that run instead,
  // unless it is a URL (a link is never cut in the middle).
  if (cut >= 0 && cut < maxChars / 2) {
    let runEnd = maxChars;
    while (runEnd < text.length && !isWhitespace(text[runEnd])) runEnd++;
    const run = text.slice(cut + 1, runEnd);
    if (run.length > maxChars && !/^https?:\/\//i.test(run)) {
      return { text: text.slice(0, graphemeSafeCut(text, maxChars)), truncated: true, plain: false };
    }
  }
  if (cut > 0) {
    const head = text.slice(0, cut).trimEnd();
    if (head) return { text: head, truncated: true, plain: false };
  }

  // The first token is longer than the limit: a URL is moved or kept whole, anything else is cut between graphemes.
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (start >= maxChars) break;
    if (end <= maxChars) continue;
    if (start > 0) return { text: text.slice(0, start).trimEnd(), truncated: true, plain: false };
    if (match[0].length <= MAX_WHOLE_URL_CHARS) return { text: match[0], truncated: end < text.length, plain: false };
    return { text: text.slice(0, graphemeSafeCut(text, maxChars)), truncated: true, plain: true };
  }
  return { text: text.slice(0, graphemeSafeCut(text, maxChars)), truncated: true, plain: false };
}
