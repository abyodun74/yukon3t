/**
 * Talking to the embedded players Muse can control: sound, restart, and "this video ended" (which is what moves the
 * feed to the next Muse). Pure: which URL to load, which messages to post, what a received message means.
 *
 * - TikTok: the documented Embed Player (https://developers.tiktok.com/doc/embed-player).
 * - Vimeo: the player's postMessage API (what their player.js uses).
 * - YouTube: the same messages the official IFrame API script sends (`enablejsapi=1`), without loading that script.
 *
 * Instagram, Facebook and Dailymotion have nothing like this in their plain iframe embed: they keep the platform's own
 * player (embedSrc), whose sound and ending this app cannot see.
 */
import { embedSrc, type EmbedProvider, type ParsedEmbed } from "@/lib/video-embed";

export type ControllableProvider = "YOUTUBE" | "VIMEO" | "TIKTOK";
export type PlayerCommand = "play" | "mute" | "unmute" | "restart";
export type PlayerSignal = "ready" | "playing" | "paused" | "ended";

const ORIGINS: Record<ControllableProvider, string> = {
  YOUTUBE: "https://www.youtube-nocookie.com",
  VIMEO: "https://player.vimeo.com",
  TIKTOK: "https://www.tiktok.com",
};

export function isControllableProvider(provider: EmbedProvider | null): provider is ControllableProvider {
  return provider === "YOUTUBE" || provider === "VIMEO" || provider === "TIKTOK";
}

export function playerOrigin(provider: ControllableProvider): string {
  return ORIGINS[provider];
}

/** The iframe src for a Muse card: a controllable player where there is one. Starts muted (always allowed to play). */
export function museEmbedSrc(embed: ParsedEmbed): string {
  if (embed.provider === "YOUTUBE") return `${embedSrc(embed)}&enablejsapi=1&rel=0`;
  if (embed.provider === "TIKTOK") {
    return `https://www.tiktok.com/player/v1/${embed.id}?autoplay=1&rel=0&music_info=1&description=1`;
  }
  return embedSrc(embed);
}

// YouTube and Vimeo take JSON strings; TikTok takes an object marked as a player message.
const youtube = (body: Record<string, unknown>) => JSON.stringify({ ...body, id: "muse", channel: "widget" });
const youtubeCommand = (func: string, args: unknown[] = []) => youtube({ event: "command", func, args });
const vimeo = (method: string, value?: unknown) => JSON.stringify({ method, value });
const tiktok = (type: string, value?: unknown) => ({ "x-tiktok-player": true, type, value });

/** Sent once the player page has loaded, so that it starts reporting what it does. TikTok reports on its own. */
export function handshakeMessages(provider: ControllableProvider): unknown[] {
  if (provider === "YOUTUBE") return [youtube({ event: "listening" }), youtubeCommand("addEventListener", ["onStateChange"])];
  if (provider === "VIMEO") return ["play", "pause", "finish"].map((name) => vimeo("addEventListener", name));
  return [];
}

export function commandMessages(provider: ControllableProvider, command: PlayerCommand): unknown[] {
  if (provider === "YOUTUBE") {
    if (command === "restart") return [youtubeCommand("seekTo", [0, true]), youtubeCommand("playVideo")];
    return [youtubeCommand({ play: "playVideo", mute: "mute", unmute: "unMute" }[command])];
  }
  if (provider === "VIMEO") {
    if (command === "restart") return [vimeo("setCurrentTime", 0), vimeo("play")];
    if (command === "play") return [vimeo("play")];
    return [vimeo("setMuted", command === "mute")];
  }
  if (command === "restart") return [tiktok("seekTo", 0), tiktok("play")];
  return [tiktok(command === "unmute" ? "unMute" : command)];
}

/** YouTube's and TikTok's player states: 0 ended, 1 playing, 2 paused. */
function fromState(state: unknown): PlayerSignal | null {
  return state === 0 ? "ended" : state === 1 ? "playing" : state === 2 ? "paused" : null;
}

/** What a message from the player means, or null for anything else. Never throws: the data is another site's. */
export function readPlayerMessage(provider: ControllableProvider, data: unknown): PlayerSignal | null {
  let message = data;
  if (typeof message === "string") {
    try {
      message = JSON.parse(message);
    } catch {
      return null;
    }
  }
  if (!message || typeof message !== "object") return null;
  const m = message as Record<string, unknown>;

  if (provider === "YOUTUBE") {
    if (m.event === "onReady" || m.event === "initialDelivery") return "ready";
    if (m.event === "onStateChange") return fromState(m.info);
    if (m.event === "infoDelivery") return fromState((m.info as { playerState?: unknown } | null)?.playerState);
    return null;
  }
  if (provider === "VIMEO") {
    if (m.event === "ready") return "ready";
    if (m.event === "play") return "playing";
    if (m.event === "pause") return "paused";
    return m.event === "finish" ? "ended" : null;
  }
  if (m["x-tiktok-player"] !== true) return null;
  if (m.type === "onPlayerReady") return "ready";
  return m.type === "onStateChange" ? fromState(m.value) : null;
}
