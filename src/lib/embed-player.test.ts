import { describe, expect, it } from "vitest";
import {
  commandMessages,
  handshakeMessages,
  isControllableProvider,
  museEmbedSrc,
  readPlayerMessage,
} from "@/lib/embed-player";

describe("embed player", () => {
  it("only YouTube, Vimeo and TikTok can be controlled", () => {
    for (const p of ["YOUTUBE", "VIMEO", "TIKTOK"] as const) expect(isControllableProvider(p)).toBe(true);
    for (const p of ["INSTAGRAM", "FACEBOOK", "DAILYMOTION", null] as const) expect(isControllableProvider(p)).toBe(false);
  });

  it("loads the controllable player", () => {
    expect(museEmbedSrc({ provider: "YOUTUBE", id: "dQw4w9WgXcQ" })).toContain("enablejsapi=1");
    expect(museEmbedSrc({ provider: "TIKTOK", id: "123" })).toMatch(/^https:\/\/www\.tiktok\.com\/player\/v1\/123\?autoplay=1/);
    expect(museEmbedSrc({ provider: "INSTAGRAM", id: "reel/abc" })).toBe("https://www.instagram.com/reel/abc/embed");
  });

  it("reads each player's ended, playing and paused", () => {
    expect(readPlayerMessage("YOUTUBE", JSON.stringify({ event: "onStateChange", info: 0 }))).toBe("ended");
    expect(readPlayerMessage("YOUTUBE", JSON.stringify({ event: "infoDelivery", info: { playerState: 1 } }))).toBe("playing");
    expect(readPlayerMessage("YOUTUBE", JSON.stringify({ event: "infoDelivery", info: { currentTime: 4 } }))).toBeNull();
    expect(readPlayerMessage("VIMEO", JSON.stringify({ event: "finish" }))).toBe("ended");
    expect(readPlayerMessage("TIKTOK", { "x-tiktok-player": true, type: "onStateChange", value: 2 })).toBe("paused");
    expect(readPlayerMessage("TIKTOK", { type: "onStateChange", value: 0 })).toBeNull();
  });

  it("ignores junk without throwing", () => {
    for (const data of [null, 5, "not json", "null", {}]) expect(readPlayerMessage("YOUTUBE", data)).toBeNull();
  });

  it("sends restart as a seek then play", () => {
    expect(commandMessages("TIKTOK", "restart")).toMatchObject([{ type: "seekTo", value: 0 }, { type: "play" }]);
    expect(commandMessages("YOUTUBE", "restart")).toHaveLength(2);
    expect(commandMessages("VIMEO", "unmute")).toEqual([JSON.stringify({ method: "setMuted", value: false })]);
    expect(handshakeMessages("TIKTOK")).toEqual([]);
  });
});
