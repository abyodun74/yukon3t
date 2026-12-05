import { describe, expect, it, vi } from "vitest";
import {
  chatMediaPrivateMode,
  chatMediaPrivateScope,
  composerUsesPrivateMedia,
  newChatMediaGoesPrivate,
  parseChatMediaPrivateMode,
} from "./chat-media-flag";

describe("CHAT_MEDIA_PRIVATE parsing", () => {
  it("defaults to off when unset or empty", () => {
    expect(parseChatMediaPrivateMode(undefined)).toEqual({ mode: "off", valid: true });
    expect(parseChatMediaPrivateMode(null)).toEqual({ mode: "off", valid: true });
    expect(parseChatMediaPrivateMode("")).toEqual({ mode: "off", valid: true });
    expect(parseChatMediaPrivateMode("   ")).toEqual({ mode: "off", valid: true });
  });

  it("accepts the three values, any case, trimmed", () => {
    expect(parseChatMediaPrivateMode("off").mode).toBe("off");
    expect(parseChatMediaPrivateMode("secret").mode).toBe("secret");
    expect(parseChatMediaPrivateMode(" ALL ").mode).toBe("all");
    expect(parseChatMediaPrivateMode("Secret")).toEqual({ mode: "secret", valid: true });
  });

  it("treats anything else as off (never half-on), flagged invalid", () => {
    for (const raw of ["1", "true", "on", "yes", "secrets", "al", "all,secret", "private", "0"]) {
      expect(parseChatMediaPrivateMode(raw)).toEqual({ mode: "off", valid: false });
    }
  });

  it("reads the env and reports an unknown value once", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(chatMediaPrivateMode({})).toBe("off");
    expect(chatMediaPrivateMode({ CHAT_MEDIA_PRIVATE: "all" })).toBe("all");
    expect(chatMediaPrivateMode({ CHAT_MEDIA_PRIVATE: "bogus" })).toBe("off");
    expect(chatMediaPrivateMode({ CHAT_MEDIA_PRIVATE: "bogus" })).toBe("off");
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it("sends new media private only with the bucket, and per mode", () => {
    expect(newChatMediaGoesPrivate("off", { secret: true }, true)).toBe(false);
    expect(newChatMediaGoesPrivate("secret", { secret: false }, true)).toBe(false);
    expect(newChatMediaGoesPrivate("secret", { secret: true }, true)).toBe(true);
    // Phase 3: `all` covers every chat, secret or not; never without the bucket.
    expect(newChatMediaGoesPrivate("all", { secret: false }, true)).toBe(true);
    expect(newChatMediaGoesPrivate("all", { secret: true }, true)).toBe(true);
    expect(newChatMediaGoesPrivate("all", { secret: true }, false)).toBe(false);
    expect(newChatMediaGoesPrivate("all", { secret: false }, false)).toBe(false);
  });

  it("the switch matrix: page scope x chat state -> composer choice agrees with the server rule", () => {
    for (const mode of ["off", "secret", "all"] as const) {
      for (const bucket of [true, false]) {
        const scope = chatMediaPrivateScope(mode, bucket);
        expect(scope).toBe(!bucket || mode === "off" ? "none" : mode);
        for (const secret of [true, false]) {
          // What the composer picks before sending is exactly what the server will require.
          expect(composerUsesPrivateMedia(scope, secret)).toBe(newChatMediaGoesPrivate(mode, { secret }, bucket));
        }
      }
    }
  });

  it("the repo default in .env.example is off", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync(".env.example", "utf8")).toMatch(/^CHAT_MEDIA_PRIVATE="off"$/m);
    expect(readFileSync(".env.example", "utf8")).toMatch(/^R2_CHAT_BUCKET_NAME=""$/m);
  });
});
