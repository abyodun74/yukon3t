import type { ReactNode } from "react";
import Link from "next/link";
import { classifyLink } from "@/lib/app-links";
import { URL_FLAGS, URL_SOURCE, findStreetAddresses, mapsUrlForAddress } from "@/lib/street-address";

/**
 * Renders `text` as plain text with any http(s) URL turned into a real clickable link (chat messages, post captions,
 * comments shown through TruncatedText). The link text is always what was typed. Where it goes depends on what it
 * points to (classifyLink, src/lib/app-links.ts):
 * - a YuKon3t page (https://yukon3t.com/..., www too) is an in-app link to that path: same window, client-side
 *   navigation, so in the native app it never leaves the WebView for Safari/Chrome;
 * - any other site opens outside the app (target="_blank" + rel="noopener noreferrer": a new tab on the web, the
 *   system browser in the app).
 * - with `{ addresses: true }` (chat message bodies only) a conservative English-style street address
 *   (src/lib/street-address.ts) opens in Google Maps (search link, new window; the Maps app on Android). Never inside a URL.
 * onClick stops propagation so tapping the link inside a clickable bubble/card doesn't also trigger whatever that
 * container's own click does.
 */
export function linkifyText(text: string, options: { addresses?: boolean } = {}): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;
  const pieces: Array<{ start: number; end: number; address: boolean }> = [];
  for (const match of text.matchAll(new RegExp(URL_SOURCE, URL_FLAGS))) {
    const start = match.index ?? 0;
    pieces.push({ start, end: start + match[0].length, address: false });
  }
  for (const { start, end } of options.addresses ? findStreetAddresses(text) : []) pieces.push({ start, end, address: true });
  pieces.sort((a, b) => a.start - b.start);
  for (const piece of pieces) {
    if (piece.start < lastIndex) continue;
    const url = text.slice(piece.start, piece.end);
    if (piece.start > lastIndex) nodes.push(text.slice(lastIndex, piece.start));
    if (piece.address) {
      nodes.push(
        <a
          key={key++}
          href={mapsUrlForAddress(url)}
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
          onClick={(e) => e.stopPropagation()}
        >
          {url}
        </a>,
      );
      lastIndex = piece.end;
      continue;
    }
    const target = classifyLink(url);
    if (target.kind === "internal") {
      nodes.push(
        <Link key={key++} href={target.path} prefetch={false} className="underline" onClick={(e) => e.stopPropagation()}>
          {url}
        </Link>,
      );
    } else if (target.kind === "external") {
      nodes.push(
        <a
          key={key++}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
          onClick={(e) => e.stopPropagation()}
        >
          {url}
        </a>,
      );
    } else {
      nodes.push(url);
    }
    lastIndex = piece.end;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes.length > 0 ? nodes : [text];
}
