"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";
import {
  commandMessages,
  handshakeMessages,
  playerOrigin,
  readPlayerMessage,
  type ControllableProvider,
  type PlayerCommand,
} from "@/lib/embed-player";

/** A pause this soon after asking for sound is the browser refusing it, not the viewer. */
export const EMBED_SOUND_REFUSED_MS = 1500;
/** How often, and how many times, the hello is repeated until the player answers (it ignores it while still starting). */
const HELLO_EVERY_MS = 300;
const HELLO_TRIES = 30;

/**
 * Drives the player inside a Muse card's iframe (src/lib/embed-player.ts). It is started muted; the feed's sound
 * setting is given only once it is really playing (asking before that stops the browser from starting it at all). Only
 * messages from this iframe's own window and the player's own origin are read.
 */
export function useEmbedPlayer({
  iframeRef,
  provider,
  active,
  muted,
  onSoundBlocked,
  onPlaying,
  onEnded,
}: {
  iframeRef: RefObject<HTMLIFrameElement | null>;
  /** Null for a card with no controllable player: the hook then does nothing. */
  provider: ControllableProvider | null;
  /** This card is the one being watched. */
  active: boolean;
  muted: boolean;
  onSoundBlocked: () => void;
  onPlaying: () => void;
  onEnded: () => void;
}) {
  const heardRef = useRef(false);
  const playingRef = useRef(false);
  const endedRef = useRef(false);
  // The sound setting has been given to this player (once per load; later only when the viewer changes it).
  const soundGivenRef = useRef(false);
  const askedForSoundAtRef = useRef<number | null>(null);
  const latest = useRef({ muted, onSoundBlocked, onPlaying, onEnded });
  useEffect(() => {
    latest.current = { muted, onSoundBlocked, onPlaying, onEnded };
  });

  const post = useCallback(
    (messages: unknown[]) => {
      if (!provider) return;
      for (const message of messages) iframeRef.current?.contentWindow?.postMessage(message, playerOrigin(provider));
    },
    [iframeRef, provider],
  );
  const send = useCallback(
    (command: PlayerCommand) => {
      if (provider) post(commandMessages(provider, command));
    },
    [post, provider],
  );

  const applySound = useCallback(() => {
    if (latest.current.muted) {
      askedForSoundAtRef.current = null;
      send("mute");
    } else {
      askedForSoundAtRef.current = Date.now();
      send("unmute");
    }
  }, [send]);

  useEffect(() => {
    if (!provider) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== playerOrigin(provider)) return;
      if (!event.source || event.source !== iframeRef.current?.contentWindow) return;
      const signal = readPlayerMessage(provider, event.data);
      if (!signal) return;
      const first = !heardRef.current;
      heardRef.current = true;
      if ((first || signal === "ready") && !soundGivenRef.current) {
        send("mute");
        send("play");
      }
      if (signal === "ready") {
        // Vimeo drops a listener asked for before it was ready, and "ready" ends the hellos: ask again now.
        if (provider === "VIMEO") post(handshakeMessages(provider));
        return;
      }
      const wasPlaying = playingRef.current;
      playingRef.current = signal === "playing";
      if (signal === "playing" && !wasPlaying) {
        latest.current.onPlaying();
        if (!soundGivenRef.current) {
          soundGivenRef.current = true;
          applySound();
        }
      }
      // YouTube reports one ending in two messages.
      if (signal === "ended" && !endedRef.current) latest.current.onEnded();
      endedRef.current = signal === "ended";
      const asked = askedForSoundAtRef.current;
      if (signal === "paused" && asked !== null && Date.now() - asked < EMBED_SOUND_REFUSED_MS) {
        askedForSoundAtRef.current = null;
        send("mute");
        send("play");
        latest.current.onSoundBlocked();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [provider, iframeRef, applySound, send, post]);

  // The viewer's sound choice, when it changes while the player is up.
  useEffect(() => {
    if (soundGivenRef.current) applySound();
  }, [muted, applySound]);

  // Say hello until the player answers: the first card's iframe can have loaded before React attached onLoad.
  const helloRef = useRef<number | null>(null);
  const hello = useCallback(() => {
    if (!provider) return;
    if (helloRef.current !== null) window.clearInterval(helloRef.current);
    let tries = 0;
    const greet = () => {
      if (heardRef.current || ++tries > HELLO_TRIES) {
        if (helloRef.current !== null) window.clearInterval(helloRef.current);
        helloRef.current = null;
        return;
      }
      post(handshakeMessages(provider));
    };
    helloRef.current = window.setInterval(greet, HELLO_EVERY_MS);
    greet();
  }, [provider, post]);

  useEffect(() => {
    if (active) hello();
    return () => {
      if (helloRef.current !== null) window.clearInterval(helloRef.current);
      helloRef.current = null;
    };
  }, [active, hello]);

  /** The iframe loaded a page (the player, or about:blank once scrolled away): it is a new player. */
  const onLoad = useCallback(() => {
    heardRef.current = false;
    playingRef.current = false;
    endedRef.current = false;
    soundGivenRef.current = false;
    askedForSoundAtRef.current = null;
    if (active) hello();
  }, [active, hello]);

  return { send, onLoad };
}
