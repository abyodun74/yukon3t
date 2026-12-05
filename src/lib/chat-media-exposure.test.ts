import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Source guards for private chat media, Phase 1 (CLAUDE.md "Private chat media"): no browser payload carries a raw chat
// file URL or storage key for non-view-once media; every producer maps rows through toClientMessage(s), and the chat
// UI renders only route paths (or a Giphy URL / blob: preview).

const read = (p: string) => readFileSync(p, "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "generated" || name === "node_modules") continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full.replace(/\\/g, "/"));
  }
  return out;
}

describe("chat media never reaches a browser as a stored URL or key", () => {
  it("both thread pages map their messages through toClientMessages before ChatThread", () => {
    for (const page of ["src/app/messages/[id]/page.tsx", "src/app/collab/[id]/page.tsx"]) {
      const src = read(page);
      expect(src, page).toContain("const messages = toClientMessages(recentMessages.reverse());");
      expect(src, page).toMatch(/initialMessages=\{messages\}/);
    }
  });

  it("the message actions return mapped rows only", () => {
    const src = read("src/app/actions/messages.ts");
    // Every place a message or message list is handed back.
    const returns = src.match(/return \{ error: null, messages?: [^}]*\}/g) ?? [];
    expect(returns.length).toBeGreaterThanOrEqual(4);
    for (const r of returns) expect(r, r).toMatch(/toClientMessages?\(/);
  });

  it("any page or action that reads Message rows with media for a client goes through the mapper", () => {
    const files = walk("src/app").filter((f) => /prisma\.message\.findMany\(/.test(read(f)) && /page\.tsx$/.test(f));
    for (const f of files) expect(read(f), f).toContain("toClientMessages(");
  });

  it("the chat UI never renders a message row's stored URL", () => {
    const thread = read("src/components/chat-thread.tsx");
    expect(thread).not.toMatch(/\bmessage\.media(Url|ThumbnailUrl)\b/);
    expect(thread).not.toMatch(/\bm\.media(Url|ThumbnailUrl)\b/);
    // The composer holds the keys of files the sender has just uploaded (to send them); a stored row's key never appears.
    expect(thread).not.toMatch(/\b(message|m|row)\.media(Thumbnail)?Key\b/);
    // The bubble's own type has no storage fields (only the story preview, a later pass, keeps its own).
    const type = thread.slice(thread.indexOf("type MessageData = {"), thread.indexOf("type CorrectionData"));
    const outsideStory = type.replace(/story: \{[\s\S]*?\} \| null;/, "");
    expect(outsideStory).not.toMatch(/mediaUrl|mediaThumbnailUrl/);
    expect(outsideStory).toContain("mediaSrc: string | null;");
    // Video and voice notes play through the resolver hook; no next/image anywhere near chat media.
    expect(thread).toContain("useChatMediaSource(src, videoRef)");
    expect(thread).toContain("useChatMediaSource(src, audioRef)");
    expect(thread).not.toContain("next/image");
  });

  it("the moderation queue's message preview links the route, not the file", () => {
    const src = read("src/lib/report-content-preview.ts");
    expect(src).not.toMatch(/href: message\.mediaUrl/);
    expect(src).not.toMatch(/message\.mediaThumbnailUrl \?\?/);
    expect(src).toContain("clientMediaSources(");
  });

  it("the data export writes route links, not stored URLs or keys", () => {
    const src = read("src/app/actions/profile.ts");
    expect(src).toContain("sentMessages: data.sentMessages.map((m) => exportSentMessage(m))");
    expect(src).not.toMatch(/JSON\.stringify\(\{ \.\.\.data,/);
  });

  it("no view-once key or chat key is selected into a client payload", () => {
    for (const f of ["src/app/messages/[id]/page.tsx", "src/app/collab/[id]/page.tsx"]) {
      expect(read(f)).not.toMatch(/viewOnceMedia/);
    }
  });

  it("long-press copy picture sends the session cookie to the same-origin route", () => {
    expect(read("src/lib/copy-image.ts")).toContain('credentials: "same-origin"');
    expect(read("src/lib/copy-image.ts")).not.toContain('credentials: "omit"');
  });

  it("the service worker still ignores /api/* (no chat media cache)", () => {
    const sw = read("public/sw.js");
    expect(sw).toMatch(/\/api\//);
    expect(sw).not.toMatch(/chat-media/);
  });
});
