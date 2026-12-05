import { describe, expect, it } from "vitest";
import {
  CHAT_MEDIA_IMAGE_LINK_SECONDS,
  CHAT_MEDIA_REMINT_BEFORE_MS,
  CHAT_MEDIA_RESOLVE_MAX,
  CHAT_MEDIA_STREAM_LINK_SECONDS,
  CHAT_MEDIA_WINDOW_SECONDS,
  SECRET_CHAT_MEDIA_IMAGE_LINK_SECONDS,
  SECRET_CHAT_MEDIA_STREAM_LINK_SECONDS,
  SECRET_CHAT_MEDIA_WINDOW_SECONDS,
  absoluteChatMediaUrl,
  chatMediaLinkPolicy,
  chatMediaPath,
  chatMediaSigningWindow,
  parseChatMediaPath,
  parseChatMediaRoute,
} from "./chat-media-links";

const ID = "cmsg0000000000000000000001";

describe("signed link lifetimes (owner decision D4: as proposed)", () => {
  it("ordinary chats: 15-minute window, 30-minute image links, 2-hour video/audio links", () => {
    expect(CHAT_MEDIA_WINDOW_SECONDS).toBe(15 * 60);
    expect(CHAT_MEDIA_IMAGE_LINK_SECONDS).toBe(30 * 60);
    expect(CHAT_MEDIA_STREAM_LINK_SECONDS).toBe(2 * 60 * 60);
  });

  it("secret chats are shorter: 5-minute window, 15-minute links", () => {
    expect(SECRET_CHAT_MEDIA_WINDOW_SECONDS).toBe(5 * 60);
    expect(SECRET_CHAT_MEDIA_IMAGE_LINK_SECONDS).toBe(15 * 60);
    expect(SECRET_CHAT_MEDIA_STREAM_LINK_SECONDS).toBe(15 * 60);
    expect(chatMediaLinkPolicy(true).windowSeconds).toBeLessThan(chatMediaLinkPolicy(false).windowSeconds);
  });

  it("every link outlives the window it was signed in, by at least the re-mint margin for streams", () => {
    for (const secret of [false, true]) {
      const p = chatMediaLinkPolicy(secret);
      expect(p.imageSeconds).toBeGreaterThan(p.windowSeconds);
      expect((p.streamSeconds - p.windowSeconds) * 1000).toBeGreaterThan(CHAT_MEDIA_REMINT_BEFORE_MS);
      // R2 presigned URLs allow at most 7 days.
      expect(p.streamSeconds).toBeLessThanOrEqual(7 * 24 * 3600);
    }
  });

  it("caps a resolve batch at 50", () => {
    expect(CHAT_MEDIA_RESOLVE_MAX).toBe(50);
  });
});

describe("chatMediaSigningWindow", () => {
  it("signs at the window start and reuses the redirect only for the rest of the window", () => {
    const start = Date.UTC(2026, 11, 5, 10, 15, 0);
    expect(chatMediaSigningWindow(start, 900)).toEqual({ signingDate: new Date(start), remainingSeconds: 900 });
    const later = start + 14 * 60 * 1000 + 30_500;
    const w = chatMediaSigningWindow(later, 900);
    expect(w.signingDate.getTime()).toBe(start);
    expect(w.remainingSeconds).toBe(30);
  });

  it("is the same URL-defining date for every instant in a window, and never returns a max-age under 1", () => {
    const start = Date.UTC(2026, 0, 1, 0, 0, 0);
    for (let t = 0; t < 900_000; t += 7_919) {
      const w = chatMediaSigningWindow(start + t, 900);
      expect(w.signingDate.getTime()).toBe(start);
      expect(w.remainingSeconds).toBeGreaterThanOrEqual(1);
      expect(w.remainingSeconds).toBeLessThanOrEqual(900);
      // The link (30 min from the window start) is still valid for ~15 minutes after the cached redirect expires
      // (max-age is rounded up to whole seconds).
      expect(start + CHAT_MEDIA_IMAGE_LINK_SECONDS * 1000 - (start + t + w.remainingSeconds * 1000)).toBeGreaterThanOrEqual(
        (CHAT_MEDIA_IMAGE_LINK_SECONDS - 900) * 1000 - 1000,
      );
    }
  });
});

describe("route paths", () => {
  it("builds and parses /api/chat-media/<id>/<variant>", () => {
    expect(chatMediaPath(ID, "m")).toBe(`/api/chat-media/${ID}/m`);
    expect(parseChatMediaPath(chatMediaPath(ID, "t"))).toEqual({ messageId: ID, variant: "t" });
    expect(parseChatMediaRoute(ID, "m")).toEqual({ messageId: ID, variant: "m" });
  });

  it("refuses anything else (fuzz)", () => {
    const bad = [
      null,
      undefined,
      "",
      "blob:https://yukon3t.com/abc",
      "https://media0.giphy.com/x.gif",
      `/api/chat-media/${ID}`,
      `/api/chat-media/${ID}/x`,
      `/api/chat-media/${ID}/m/extra`,
      `/api/chat-media/${ID.toUpperCase()}/m`,
      `/api/chat-media/../${ID}/m`,
      `/api/chat-media/${ID}%2f/m`,
      "/api/chat-media/short/m",
      `/api/chat-media/${"a".repeat(41)}/m`,
      `/api/chat-media-download/${ID}/m`,
      `https://yukon3t.com/api/chat-media/${ID}/m`,
    ];
    for (const b of bad) expect(parseChatMediaPath(b as string)).toBeNull();
    expect(parseChatMediaRoute(ID, "M")).toBeNull();
    expect(parseChatMediaRoute(`${ID}.jpg`, "m")).toBeNull();
    expect(parseChatMediaRoute(42, "m")).toBeNull();
  });

  it("absolute links for the data export", () => {
    expect(absoluteChatMediaUrl(`/api/chat-media/${ID}/m`, undefined)).toBe(`https://yukon3t.com/api/chat-media/${ID}/m`);
    expect(absoluteChatMediaUrl("/x", "https://preview.example/")).toBe("https://preview.example/x");
  });
});
