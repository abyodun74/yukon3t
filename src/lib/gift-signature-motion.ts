import { giftRevealTimeline, type GiftEffectMotion, type GiftEffectPlan } from "@/lib/gift-effect-plan";
import type { GiftItemSlug } from "@/lib/gifts-data";

// Signature motions: a few gifts replace the stage's generic "art rises in" entrance with an animation of their own
// (GiftSignatureMotion, rendered by GiftStage, so the marketplace Preview and the recipient's open screen play the same
// thing). Pure and deterministic (no randomness at render time: particles come from a seeded generator, so server and
// client markup match), client-safe, no I/O, unit-tested (gift-signature-motion.test.ts).
//
//   wave               the hand swings side to side around its wrist (decaying +-18deg to +-6deg) with motion lines.
//   high-five          the art is split into a left and a right half (the same image twice, clipped), the halves swing
//                      in from the sides and meet with a flash, a shockwave ring and clap lines, then the whole image.
//   balloon-release    a gift box appears, its lid pops and the balloon bunch rises out of it, sways and hovers.
//   confetti-rise      a burst of confetti launches from the bottom and flutters up, the confetti icon rises in.
//   heartbeat          the Heartbeat Note rises in and, from the name's step, pulsates like a heartbeat: a smooth
//                      two-part beat ("lub-dub": a swell, back to rest, a smaller swell, back to rest, a pause) several
//                      times, each beat with a soft glow behind the note, a ring spreading from it and a light running
//                      along its pulse line. The swell returns to exactly the resting size, eased in and out (a tween,
//                      not a spring): the only signature scale that rises and comes back, on purpose (allow-listed in
//                      the test, like the like heart's `post-heart-pulse`).
//   shooting-stars     the Shooting Star rises in and, from the name's step, its star launches smaller stars upward:
//                      clear five-pointed stars, each with a glowing comet tail pointing back down to the star they
//                      came from, a few hundred ms apart, at different angles, sizes and speeds, fast off the star and
//                      slowing as they climb out of the top of the stage. A soft glint on the star marks each launch.
//                      A low-end device gets no stars (the art only fades in, a still), like reduced motion.
//
// The five free kind words added 2026-11-30 (art drawn in parts by src/components/gift-free-art.tsx; a free gift has no
// tier, so these always play in a Common-length reveal, ~4 s):
//   heart-pop          Purple Heart: the glossy heart pops in, beats twice (rises and comes back to exactly scale(1),
//                      eased, like the Heartbeat Note's pulse; allow-listed in the test) and releases a few small purple
//                      hearts that float up and fade.
//   hug                Warm Hug: the two arms close gently round the lavender glow from open, give one squeeze (a small
//                      inward turn and back) and the glow brightens, with a soft bloom of light.
//   bloom              Little Sunflower: the seed head, then two rings of petals open (grow and turn into place), then
//                      the flower sways once on its stem.
//   sun-rise           Good Vibes: the smiling sun rises into place while its rays slowly turn, its peach halo widening.
//   letter             Thinking of You: the sealed envelope arrives, its flap opens (the closed flap folds up into its
//                      hinge, the open flap unfolds above it) and a small note slides up out of it with a light sparkle.
//                      Its final pose (and the reduced-motion still) is the open envelope with the note out.
//
// Every track animates transform and opacity only, has a finite length and fills "backwards" only: before its delay it
// holds its first keyframe, after its end the element's own CSS (globals.css "Gift signature motions") is the final
// pose, which is the gift's plain art at rest (transient layers rest at opacity 0). Timing hangs off the reveal's
// timeline: the key beat (the hand starting to wave, the hands' impact, the balloons out of the box, the confetti icon
// in place) lands on the gift name's step, which is also where GiftReveal places the tier sound's hit.
// Reduced motion ("still"): the final pose with one short fade, no particles. A low-end device ("light"): fewer
// particles, no 3D flutter, no hover, shorter swings.

export type GiftSignatureKind =
  | "wave"
  | "high-five"
  | "balloon-release"
  | "confetti-rise"
  | "heartbeat"
  | "shooting-stars"
  | "heart-pop"
  | "hug"
  | "bloom"
  | "sun-rise"
  | "letter";

/** The gifts (by item slug) that have a signature motion. */
export const GIFT_SIGNATURES: Readonly<Partial<Record<GiftItemSlug, GiftSignatureKind>>> = {
  wave: "wave",
  "high-five": "high-five",
  "birthday-balloons": "balloon-release",
  confetti: "confetti-rise",
  "heartbeat-note": "heartbeat",
  "shooting-star": "shooting-stars",
  "purple-heart": "heart-pop",
  "warm-hug": "hug",
  "little-sunflower": "bloom",
  "good-vibes": "sun-rise",
  "thinking-of-you": "letter",
};

// Pivots and centres of the five free kind words' parts (fractions of the art's box; their parts share a 64x64 box).
/** Purple Heart: the heart's centre (it pops and beats around it). */
export const PURPLE_HEART_CENTER = { x: 0.5, y: 0.52 } as const;
/** Purple Heart: two beats (gap in ms, peak scales), each a swell and back to exactly scale(1). */
export const PURPLE_HEART_BEAT = { gapMs: 520, firstScale: 1.13, secondScale: 1.09 } as const;
/** Purple Heart: how many small hearts float up after the second beat. */
export const PURPLE_HEART_FLOATS = { full: 6, light: 3 } as const;
/** Purple Heart: the floating hearts' colours (from the like heart's gradient). */
export const PURPLE_HEART_PALETTE = ["#b46cf2", "#9b4de6", "#d0a0ff", "#c48af5"] as const;
/**
 * Warm Hug (a person holding the glow to their chest, gift-free-art.tsx): each arm turns from its shoulder (upper arm)
 * and its elbow (forearm + hand), start side and end side; the squeeze presses towards the glow's centre.
 */
export const HUG_SHOULDER_START = { x: 0.275, y: 0.478 } as const;
export const HUG_SHOULDER_END = { x: 0.725, y: 0.478 } as const;
export const HUG_ELBOW_START = { x: 0.231, y: 0.741 } as const;
export const HUG_ELBOW_END = { x: 0.769, y: 0.741 } as const;
/** Warm Hug: the glow's centre (it brightens there; the squeeze presses towards it). */
export const HUG_GLOW_CENTER = { x: 0.5, y: 0.569 } as const;
/**
 * Warm Hug: the open pose (the start-side upper arm turned out from the shoulder by `shoulderDeg`, its forearm unfolded
 * up and out by `elbowDeg`; the end side mirrored: arms wide, ready to hug), the close (ms, a long gentle ease) and the
 * one squeeze (both arms and the glow pressed to `squeezeScaleX` of their width and back, over `squeezeMs`).
 */
export const HUG_ARMS = { shoulderDeg: 45, elbowDeg: -90, closeMs: { full: 1000, light: 750 }, squeezeScaleX: 0.93, squeezeMs: 450 } as const;
/** Little Sunflower: the head's centre (petals open round it) and the stem's foot (it sways from there). */
export const SUNFLOWER_HEAD = { x: 0.5, y: 0.406 } as const;
export const SUNFLOWER_FOOT = { x: 0.5, y: 0.93 } as const;
/** Good Vibes: the sun's centre (its rays turn round it). */
export const SUN_CENTER = { x: 0.5, y: 0.5 } as const;
/** Thinking of You: the flap's hinge (the envelope's top edge); both flaps fold from it. */
export const LETTER_HINGE = { x: 0.5, y: 0.353 } as const;
/** Thinking of You: how long the sealed envelope holds still after the name's step before its flap opens (ms). */
export const LETTER_SEALED_HOLD_MS = 400;
/** Thinking of You: the sparkles' colours (warm gold and lilac, so they read on the pale disc and the dark stage). */
export const LETTER_SPARKLE_COLORS = ["#ffcf5a", "#b98cf5", "#ffe08a"] as const;

/** The Shooting Star's star (fraction of the art's box): where the stars it shoots launch from. */
export const SHOOTING_STAR_SOURCE = { x: 0.815, y: 0.47 } as const;

/**
 * The Shooting Star's volley (full motion only): how many stars, the gap between launches (ms, before jitter), each
 * star's flight time (ms), how far it climbs (in art sizes: past the top of the stage on every layout) and its head
 * and tail size (in art sizes). Angles are degrees from straight up (negative = to the left, where there is more room:
 * the star sits on the art's right).
 */
export const SHOOTING_STARS = {
  /** `short`: in a Common-length (~4 s) score, so the volley ends within it (the gift itself is Rare). */
  count: { full: 7, short: 4 },
  gapMs: 300,
  flightMs: { min: 1050, max: 1450 },
  climb: { min: 1.45, max: 1.95 },
  head: { min: 0.13, max: 0.21 },
  tail: { min: 0.5, max: 0.75 },
  angles: [-12, -32, 6, -24, -42, -4, 14],
} as const;

/** The Heartbeat Note's music note (fraction of the art's box): the beat swells around it, the glow and rings start here. */
export const HEARTBEAT_CENTER = { x: 0.6, y: 0.52 } as const;

/** The Heartbeat Note's pulse line (fraction of the art's box): its height and where it starts and ends. */
export const HEARTBEAT_LINE = { y: 0.578, from: 0.1, to: 0.9 } as const;

/** One heartbeat (ms): the swell ("lub"), back, the smaller swell ("dub"), back, then the pause before the next. */
export const HEARTBEAT = { periodMs: 900, lubScale: 1.1, dubScale: 1.05, beats: { full: 6, light: 3 } } as const;

/** No signature runs longer than this (ms), whatever the tier. */
export const SIGNATURE_MAX_MS = 8000;

/** Confetti colours: the gift tiers' hues plus the brand's warm accents. */
export const SIGNATURE_PALETTE = ["#ffcc4d", "#ff5fa2", "#4fa3ff", "#4cd07d", "#b26bff", "#ff8a3d", "#3fd6c6"] as const;

/** Where the High five art is split (fraction of its width): the column where the two hands touch in the icon. */
export const HIGH_FIVE_SPLIT = 0.5;

/** Where the hands touch in the High five art (fraction of the art's box): the flash, ring and clap lines start here. */
export const HIGH_FIVE_CONTACT = { x: 0.5, y: 0.42 } as const;

/** The Wave's pivot (fraction of the art's box): the forearm in the cuff, so the hand swings from below the wrist. */
export const WAVE_PIVOT = { x: 0.7, y: 0.84 } as const;

/** The balloon bunch's anchor (fraction of the art's box): where its strings meet; it grows from and sways around it. */
export const BALLOON_ANCHOR = { x: 0.51, y: 0.87 } as const;

/** The gift box the balloons come out of (fractions of the art's box). */
export const BALLOON_BOX = { x: 0.51, top: 0.74, width: 0.36, height: 0.24 } as const;

export type SignatureKeyframe = { offset: number; transform?: string; opacity?: number; easing?: string };

export type SignatureTrack = {
  delayMs: number;
  durationMs: number;
  /** Always finite. */
  iterations: number;
  keyframes: SignatureKeyframe[];
};

export type SignatureParticle = {
  /** The data-sig id of its track. */
  id: string;
  shape: "rect" | "circle" | "line" | "heart" | "sparkle";
  color: string;
  /** Start position, as a fraction of the art's box (its centre). */
  x: number;
  y: number;
  /** Size in px. */
  width: number;
  height: number;
};

/** One star the Shooting Star launches: its flight is the track `id`, its tail growing out behind it is `${id}t`. */
export type ShootingStarFlight = {
  id: string;
  /** Launch point, as a fraction of the art's box. */
  x: number;
  y: number;
  /** Direction of travel, degrees from straight up (negative = left). */
  angle: number;
  /** Head size and tail length in px. */
  head: number;
  tail: number;
};

export type GiftSignaturePlan = {
  kind: GiftSignatureKind;
  motion: GiftEffectMotion;
  /** Track per data-sig id; a layer without a track sits in its final (CSS) pose. */
  tracks: Record<string, SignatureTrack>;
  particles: SignatureParticle[];
  /** The Shooting Star's stars (empty for every other kind). */
  stars: ShootingStarFlight[];
  /** The key beat, aligned with the name's step (the sound's hit). */
  keyBeatMs: number;
  /** When the art is in place and fully visible. */
  arrivedMs: number;
  /** When the last track has finished. */
  endMs: number;
};

/** The signature of a reveal's items: only a single-item gift has one (a box keeps the plain stage). */
export function giftSignatureFor(items: readonly { slug: string }[]): GiftSignatureKind | null {
  if (items.length !== 1) return null;
  return (GIFT_SIGNATURES as Readonly<Record<string, GiftSignatureKind>>)[items[0].slug] ?? null;
}

/** The reveal's cue for the key beat: the gift name's step (GiftReveal places the sound's hit there too). */
export function signatureCueMs(effect: GiftEffectPlan): number {
  const timeline = giftRevealTimeline(effect, { hasMessage: false });
  return timeline.steps.find((s) => s.step === "name")?.delayMs ?? 0;
}

/** A small seeded generator (mulberry32): the same seed always gives the same particles. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const px = (n: number) => `${r1(n)}px`;
const deg = (n: number) => `${r1(n)}deg`;

const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
const EASE_IN_OUT = "cubic-bezier(0.45, 0, 0.55, 1)";
const EASE_IN = "cubic-bezier(0.55, 0, 0.85, 0.4)";

type Key = { at: number; transform?: string; opacity?: number; easing?: string };

/** A track from keys at absolute times (ms from the reveal's start); each key's easing leads to the next key. */
function track(keys: Key[], iterations = 1): SignatureTrack {
  const start = keys[0].at;
  const end = keys[keys.length - 1].at;
  const span = Math.max(1, end - start);
  return {
    delayMs: Math.round(start),
    durationMs: Math.round(span),
    iterations,
    keyframes: keys.map((k) => ({
      offset: r3((k.at - start) / span),
      ...(k.transform !== undefined ? { transform: k.transform } : {}),
      ...(k.opacity !== undefined ? { opacity: k.opacity } : {}),
      ...(k.easing ? { easing: k.easing } : {}),
    })),
  };
}

function trackEnd(t: SignatureTrack): number {
  return t.delayMs + t.durationMs * t.iterations;
}

function finish(
  kind: GiftSignatureKind,
  motion: GiftEffectMotion,
  tracks: Record<string, SignatureTrack>,
  particles: SignatureParticle[],
  keyBeatMs: number,
  arrivedMs: number,
  stars: ShootingStarFlight[] = [],
): GiftSignaturePlan {
  const endMs = Math.max(0, ...Object.values(tracks).map(trackEnd));
  return { kind, motion, tracks, particles, stars, keyBeatMs: Math.round(keyBeatMs), arrivedMs: Math.round(arrivedMs), endMs };
}

/** Reduced motion: the final pose, the art fading in once. */
function stillPlan(kind: GiftSignatureKind, fadeMs: number): GiftSignaturePlan {
  const fade = track([
    { at: 0, opacity: 0, easing: "ease-out" },
    { at: fadeMs, opacity: 1 },
  ]);
  return finish(kind, "still", { art: fade }, [], 0, fadeMs);
}

function wavePlan(motion: GiftEffectMotion, hit: number, size: number): GiftSignaturePlan {
  const light = motion === "light";
  const art = track([
    { at: 0, transform: `translateY(${px(size * 0.08)})`, opacity: 0, easing: EASE_OUT },
    { at: hit, transform: "translateY(0px)", opacity: 1 },
  ]);
  // Decaying swings around the wrist, each extreme eased in and out like a real wave.
  const swingMs = light ? 1100 : 1800;
  const angles = light ? [0, 14, -9, 0] : [0, 18, -14, 10, -6, 0];
  const at = light ? [0, 0.26, 0.62, 1] : [0, 0.14, 0.36, 0.58, 0.8, 1];
  const swing = track(angles.map((a, i) => ({ at: hit + at[i] * swingMs, transform: `rotate(${deg(a)})`, easing: EASE_IN_OUT })));
  const tracks: Record<string, SignatureTrack> = { art, swing };
  if (!light) {
    // Motion lines flick on beside the fingers at each extreme of the swing (end side for +, start side for -).
    const pulse = (extremes: number[], away: 1 | -1) =>
      track(
        extremes.flatMap((f, i) => {
          const t = hit + f * swingMs;
          const strength = i === 0 ? 0.9 : 0.6;
          return [
            { at: t - 160, opacity: 0, transform: "translateX(0px)", easing: EASE_OUT },
            { at: t, opacity: strength, transform: "translateX(0px)", easing: "ease-in" },
            { at: t + 220, opacity: 0, transform: `translateX(${px(away * size * 0.02)})` },
          ];
        }),
      );
    tracks.linesEnd = pulse([0.14, 0.58], 1);
    tracks.linesStart = pulse([0.36, 0.8], -1);
  }
  return finish("wave", motion, tracks, [], hit, hit);
}

/** The clip of each High five half (CSS inset(): top right bottom left, in %). Together they cover the art exactly. */
export function highFiveClips(split: number = HIGH_FIVE_SPLIT): { start: string; end: string; startWidth: number; endWidth: number } {
  const s = r3(split * 100);
  const e = r3(100 - s);
  return { start: `inset(0% ${e}% 0% 0%)`, end: `inset(0% 0% 0% ${s}%)`, startWidth: s, endWidth: e };
}

/** The halves' resting transform: identity, so at the impact they line up pixel for pixel with the whole art. */
export const HIGH_FIVE_REST = "translateX(0px) rotate(0deg)";

function highFivePlan(motion: GiftEffectMotion, hit: number, size: number): GiftSignaturePlan {
  const light = motion === "light";
  const impact = hit;
  // The halves stay on screen a moment after they meet, then the whole art takes over on the same frame.
  const handover = impact + 80;
  const half = (side: -1 | 1) =>
    track([
      { at: 0, transform: `translateX(${px(side * size * 0.62)}) rotate(${deg(light ? 0 : side * 12)})`, opacity: 0, easing: EASE_IN },
      { at: impact * 0.35, transform: `translateX(${px(side * size * 0.4)}) rotate(${deg(light ? 0 : side * 8)})`, opacity: 1, easing: EASE_IN },
      { at: impact, transform: HIGH_FIVE_REST, opacity: 1 },
      { at: handover, transform: HIGH_FIVE_REST, opacity: 1 },
    ]);
  const tracks: Record<string, SignatureTrack> = {
    art: track([
      { at: 0, opacity: 0 },
      { at: handover, opacity: 0 },
    ]),
    halfStart: half(-1),
    halfEnd: half(1),
    flash: track([
      { at: impact, transform: "scale(0.5)", opacity: 0, easing: "ease-out" },
      { at: impact + 90, transform: "scale(1)", opacity: 0.55, easing: "ease-out" },
      { at: impact + 420, transform: "scale(1.25)", opacity: 0 },
    ]),
    ring: track([
      { at: impact, transform: "scale(0.3)", opacity: 0, easing: "linear" },
      { at: impact + 40, transform: "scale(0.42)", opacity: 0.85, easing: EASE_OUT },
      { at: impact + (light ? 500 : 650), transform: "scale(2.2)", opacity: 0 },
    ]),
  };
  const particles: SignatureParticle[] = [];
  if (!light) {
    // Clap lines: short strokes flying out of the contact point in an upper fan and to the sides.
    const angles = [-150, -118, -90, -62, -30, 180, 0, -90];
    angles.forEach((a, i) => {
      const id = `clap${i}`;
      const near = size * (i === 7 ? 0.05 : 0.08);
      const far = size * (i === 7 ? 0.2 : 0.24);
      const rotate = `rotate(${deg(a + 90)})`;
      tracks[id] = track([
        { at: impact + (i % 2) * 30, transform: `${rotate} translateY(${px(-near)})`, opacity: 0, easing: EASE_OUT },
        { at: impact + 90 + (i % 2) * 30, transform: `${rotate} translateY(${px(-(near + far) / 2)})`, opacity: 1, easing: EASE_OUT },
        { at: impact + 480 + (i % 2) * 30, transform: `${rotate} translateY(${px(-far)})`, opacity: 0 },
      ]);
      particles.push({
        id,
        shape: "line",
        color: i % 3 === 0 ? "#ffffff" : SIGNATURE_PALETTE[0],
        x: HIGH_FIVE_CONTACT.x,
        y: HIGH_FIVE_CONTACT.y,
        width: Math.max(2, r1(size * 0.014)),
        height: r1(size * 0.07),
      });
    });
  }
  return finish("high-five", motion, tracks, particles, impact, handover);
}

function balloonPlan(motion: GiftEffectMotion, hit: number, size: number, random: () => number, short: boolean): GiftSignaturePlan {
  const light = motion === "light";
  const h = hit;
  const boxIn = h * 0.3;
  const pop = h * 0.45;
  const riseStart = h * 0.5;
  const settle = h + (light ? 450 : 700);
  const lift = (n: number) => `translateY(${px(size * n)})`;
  const tracks: Record<string, SignatureTrack> = {
    box: track([
      { at: 0, transform: lift(0.12), opacity: 0, easing: EASE_OUT },
      { at: boxIn, transform: lift(0), opacity: 1 },
      { at: h, transform: lift(0), opacity: 1, easing: "ease-in" },
      { at: h + 500, transform: lift(0.14), opacity: 0 },
    ]),
    lid: track([
      { at: 0, transform: `${lift(0.12)} rotate(0deg)`, opacity: 0, easing: EASE_OUT },
      { at: boxIn, transform: `${lift(0)} rotate(0deg)`, opacity: 1 },
      { at: pop, transform: `${lift(0)} rotate(0deg)`, opacity: 1, easing: EASE_OUT },
      { at: pop + 280, transform: `translate(${px(-size * 0.09)}, ${px(-size * 0.2)}) rotate(-26deg)`, opacity: 1, easing: "ease-in" },
      { at: pop + 620, transform: `translate(${px(-size * 0.16)}, ${px(-size * 0.12)}) rotate(-48deg)`, opacity: 0 },
    ]),
    // The bunch grows out of the box from where its strings meet, rising as it stretches to full size.
    art: track([
      { at: riseStart, transform: `${lift(0.04)} scale(0.15)`, opacity: 0, easing: "linear" },
      { at: riseStart + 90, transform: `${lift(0.038)} scale(0.18)`, opacity: 1, easing: EASE_OUT },
      { at: h, transform: `${lift(0.012)} scale(0.86)`, opacity: 1, easing: EASE_IN_OUT },
      { at: settle, transform: `${lift(0)} scale(1)`, opacity: 1 },
    ]),
  };
  if (!light) {
    tracks.sway = track(
      [0, 4, -3, 1.5, 0].map((a, i) => ({ at: riseStart + i * 420, transform: `rotate(${deg(a)})`, easing: EASE_IN_OUT })),
    );
    // Then it hovers, twice (once in a Common reveal's shorter score), and comes to rest.
    tracks.hover = track(
      [
        { at: settle, transform: lift(0), easing: EASE_IN_OUT },
        { at: settle + 1200, transform: lift(-0.025), easing: EASE_IN_OUT },
        { at: settle + 2400, transform: lift(0) },
      ],
      short ? 1 : 2,
    );
  }
  const particles: SignatureParticle[] = [];
  const count = light ? 4 : 8;
  for (let i = 0; i < count; i++) {
    const id = `bit${i}`;
    const side = i % 2 === 0 ? -1 : 1;
    const dx = side * size * (0.12 + random() * 0.24);
    const dy = -size * (0.22 + random() * 0.26);
    const spin = side * (200 + random() * 300);
    const start = pop + 40 + random() * 120;
    const dur = 800 + random() * 400;
    tracks[id] = track([
      { at: start, transform: "translate(0px, 0px) rotate(0deg)", opacity: 0, easing: EASE_OUT },
      { at: start + dur * 0.15, transform: `translate(${px(dx * 0.35)}, ${px(dy * 0.45)}) rotate(${deg(spin * 0.25)})`, opacity: 1, easing: EASE_OUT },
      { at: start + dur, transform: `translate(${px(dx)}, ${px(dy)}) rotate(${deg(spin)})`, opacity: 0 },
    ]);
    particles.push(confettiPiece(id, BALLOON_BOX.x + (random() - 0.5) * 0.12, BALLOON_BOX.top + 0.01, size, random));
  }
  return finish("balloon-release", motion, tracks, particles, h, h);
}

function confettiPiece(id: string, x: number, y: number, size: number, random: () => number): SignatureParticle {
  const pick = random();
  const shape: SignatureParticle["shape"] = pick < 0.6 ? "rect" : pick < 0.85 ? "circle" : "line";
  const color = SIGNATURE_PALETTE[Math.floor(random() * SIGNATURE_PALETTE.length) % SIGNATURE_PALETTE.length];
  const unit = size / 60;
  const dims =
    shape === "rect"
      ? { width: unit * (3.6 + random() * 1.6), height: unit * (1.8 + random() * 0.9) }
      : shape === "circle"
        ? (() => {
            const d = unit * (2.2 + random() * 0.9);
            return { width: d, height: d };
          })()
        : { width: unit * (1 + random() * 0.4), height: unit * (5 + random() * 2) };
  return { id, shape, color, x: r3(x), y: r3(y), width: Math.max(2, r1(dims.width)), height: Math.max(2, r1(dims.height)) };
}

function confettiPlan(motion: GiftEffectMotion, hit: number, size: number, random: () => number): GiftSignaturePlan {
  const light = motion === "light";
  const tracks: Record<string, SignatureTrack> = {
    // The confetti icon rises into place as the centrepiece while the burst goes up around it.
    art: track([
      { at: 80, transform: `translateY(${px(size * 0.1)})`, opacity: 0, easing: EASE_OUT },
      { at: hit, transform: `translateY(${px(size * 0.02)})`, opacity: 1, easing: EASE_OUT },
      { at: hit + 220, transform: "translateY(0px)", opacity: 1 },
    ]),
  };
  const particles: SignatureParticle[] = [];
  const count = light ? 12 : 32;
  const stops = light ? [0, 0.5, 1] : [0, 0.2, 0.4, 0.6, 0.8, 1];
  for (let i = 0; i < count; i++) {
    const id = `piece${i}`;
    // A third each from the bottom centre and the two bottom edges, aimed up and a little inwards.
    const lane = i % 3;
    const x0 = lane === 0 ? 0.5 + (random() - 0.5) * 0.2 : lane === 1 ? -0.14 + random() * 0.16 : 0.98 + random() * 0.16;
    const y0 = 1.04 + random() * 0.08;
    const y1 = -0.3 + random() * 0.5;
    const dx = size * ((lane === 0 ? (random() - 0.5) * 0.9 : (lane === 1 ? 1 : -1) * (0.1 + random() * 0.3)));
    const dy = -size * (y0 - y1);
    const sway = size * (0.025 + random() * 0.045) * (random() < 0.5 ? -1 : 1);
    const turns = 1.5 + random() * 2;
    const spinZ = (random() < 0.5 ? -1 : 1) * (160 + random() * 380);
    const flipX = 360 * turns;
    const flipY = 180 + random() * 360;
    const delay = random() * 280;
    const dur = (light ? 1400 : 1700) + random() * 900;
    tracks[id] = track(
      stops.map((t) => {
        // Decelerating rise (fast launch, slow near the top), a sideways flutter, fading out near the top.
        const rise = 1 - Math.pow(1 - t, 2.2);
        const x = dx * t + sway * Math.sin(t * Math.PI * 2 * (light ? 0.5 : 1.25));
        const y = dy * rise;
        const spin = light
          ? `rotate(${deg(spinZ * t)})`
          : `rotate(${deg(spinZ * t)}) rotateX(${deg(flipX * t)}) rotateY(${deg(flipY * t)})`;
        const opacity = t === 0 ? 0 : t >= 1 ? 0 : t <= 0.6 ? 1 : r3(1 - (t - 0.6) / 0.5);
        return { at: delay + t * dur, transform: `translate(${px(x)}, ${px(y)}) ${spin}`, opacity };
      }),
    );
    particles.push(confettiPiece(id, x0, y0, size, random));
  }
  return finish("confetti-rise", motion, tracks, particles, hit, hit + 220);
}

function heartbeatPlan(motion: GiftEffectMotion, hit: number, size: number, short: boolean): GiftSignaturePlan {
  const light = motion === "light";
  // A Common reveal's score is only ~4 s: fewer beats, so it ends within it.
  const beats = light || short ? HEARTBEAT.beats.light : HEARTBEAT.beats.full;
  const period = HEARTBEAT.periodMs;
  const tracks: Record<string, SignatureTrack> = {
    art: track([
      { at: 0, transform: `translateY(${px(size * 0.08)})`, opacity: 0, easing: EASE_OUT },
      { at: hit, transform: "translateY(0px)", opacity: 1 },
    ]),
  };
  // The beat: every swell eases in and out and returns to exactly scale(1) (a tween, no spring), then a pause.
  const beatKeys: Key[] = [];
  const glowKeys: Key[] = [];
  for (let i = 0; i < beats; i++) {
    const b = hit + i * period;
    beatKeys.push(
      { at: b, transform: "scale(1)", easing: EASE_IN_OUT },
      { at: b + 120, transform: `scale(${HEARTBEAT.lubScale})`, easing: EASE_IN_OUT },
      { at: b + 270, transform: "scale(1)", easing: EASE_IN_OUT },
      { at: b + 370, transform: `scale(${HEARTBEAT.dubScale})`, easing: EASE_IN_OUT },
      { at: b + 540, transform: "scale(1)", easing: EASE_IN_OUT },
    );
    glowKeys.push(
      { at: b, opacity: 0, easing: "ease-out" },
      { at: b + 120, opacity: 0.85, easing: EASE_IN_OUT },
      { at: b + 270, opacity: 0.25, easing: EASE_IN_OUT },
      { at: b + 370, opacity: 0.55, easing: "ease-in" },
      { at: b + 760, opacity: 0 },
    );
  }
  tracks.beat = track(beatKeys);
  tracks.glow = track(glowKeys);
  if (!light) {
    for (let i = 0; i < beats; i++) {
      const b = hit + i * period;
      tracks[`ring${i}`] = track([
        { at: b, transform: "scale(0.55)", opacity: 0, easing: "ease-out" },
        { at: b + 80, transform: "scale(0.66)", opacity: 0.7, easing: EASE_OUT },
        { at: b + 760, transform: "scale(1.9)", opacity: 0 },
      ]);
      // A light runs along the pulse line, left to right, through each beat.
      const travel = size * (HEARTBEAT_LINE.to - HEARTBEAT_LINE.from);
      tracks[`trace${i}`] = track([
        { at: b - 200, transform: "translateX(0px)", opacity: 0, easing: "linear" },
        { at: b - 60, transform: `translateX(${px(travel * 0.17)})`, opacity: 1, easing: "linear" },
        { at: b + 480, transform: `translateX(${px(travel * 0.83)})`, opacity: 1, easing: "linear" },
        { at: b + 620, transform: `translateX(${px(travel)})`, opacity: 0 },
      ]);
    }
  }
  return finish("heartbeat", motion, tracks, [], hit, hit);
}

/** How far along its climb a star is at time fraction t: fast off the star, slowing as it rises (ease-out, no overshoot). */
export function starClimb(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - c, 2.2);
}

const STAR_STOPS = [0, 0.05, 0.12, 0.2, 0.3, 0.42, 0.55, 0.7, 0.85, 1];

function shootingStarsPlan(motion: GiftEffectMotion, hit: number, size: number, random: () => number, short: boolean): GiftSignaturePlan {
  if (motion === "light") {
    // A low-end device: no stars, the art only fades in (no movement) and is in place on the name's step.
    const art = track([
      { at: 0, opacity: 0, easing: "ease-out" },
      { at: hit, opacity: 1 },
    ]);
    return finish("shooting-stars", motion, { art }, [], hit, hit);
  }
  const tracks: Record<string, SignatureTrack> = {
    art: track([
      { at: 0, transform: `translateY(${px(size * 0.08)})`, opacity: 0, easing: EASE_OUT },
      { at: hit, transform: "translateY(0px)", opacity: 1 },
    ]),
  };
  const lerp = (r: { min: number; max: number }, n: number) => r.min + (r.max - r.min) * n;
  const stars: ShootingStarFlight[] = [];
  const launches: number[] = [];
  const count = short ? SHOOTING_STARS.count.short : SHOOTING_STARS.count.full;
  for (let i = 0; i < count; i++) {
    const id = `star${i}`;
    const launch = hit + i * SHOOTING_STARS.gapMs + Math.round(random() * 90);
    const angle = SHOOTING_STARS.angles[i % SHOOTING_STARS.angles.length] + Math.round((random() - 0.5) * 80) / 10;
    // Big and small stars alternate, so the volley reads as varied rather than a row of copies.
    const big = i % 2 === 0;
    const head = r1(size * lerp(SHOOTING_STARS.head, big ? 0.55 + random() * 0.45 : random() * 0.45));
    const tail = r1(size * lerp(SHOOTING_STARS.tail, big ? 0.5 + random() * 0.5 : random() * 0.5));
    const climb = size * lerp(SHOOTING_STARS.climb, random());
    const flight = Math.round(lerp(SHOOTING_STARS.flightMs, random()));
    const turn = `rotate(${deg(angle)})`;
    tracks[id] = track(
      STAR_STOPS.map((t) => ({
        at: launch + t * flight,
        transform: `${turn} translateY(${px(-climb * starClimb(t))})`,
        opacity: t === 0 ? 0 : t >= 1 ? 0 : t <= 0.62 ? 1 : r3(1 - (t - 0.62) / 0.38),
      })),
    );
    // The tail grows out behind the head and is never longer than the way the star has come (so it never reaches
    // below the star it left); it only grows.
    tracks[`${id}t`] = track(
      STAR_STOPS.map((t) => ({
        at: launch + t * flight,
        transform: `scaleY(${r3(Math.min(1, (climb * starClimb(t)) / tail))})`,
        opacity: t === 0 ? 0 : 1,
      })),
    );
    stars.push({ id, x: SHOOTING_STAR_SOURCE.x, y: SHOOTING_STAR_SOURCE.y, angle, head, tail });
    launches.push(launch);
  }
  // A soft glint on the star as each one leaves it (peaks well below full opacity: a glint, not a strobe).
  tracks.launch = track(
    // Each glint is over before the next launch starts, so the keys stay in order.
    launches.flatMap((at, i) => {
      const out = Math.min(at + 260, launches[i + 1] ?? Infinity);
      return [
        { at, opacity: 0, easing: "ease-out" },
        { at: at + Math.min(70, (out - at) / 3), opacity: 0.75, easing: "ease-in" },
        { at: out, opacity: 0 },
      ];
    }),
  );
  return finish("shooting-stars", motion, tracks, [], hit, hit, stars);
}

// ---------- The five free kind words (2026-11-30) ----------

function heartPopPlan(motion: GiftEffectMotion, hit: number, size: number, random: () => number): GiftSignaturePlan {
  const light = motion === "light";
  const popFrom = Math.round(hit * 0.15);
  const tracks: Record<string, SignatureTrack> = {
    // The disc and the little accent hearts settle in; the heart itself pops (only grows: no overshoot).
    art: track([
      { at: 0, transform: "scale(0.92)", opacity: 0, easing: EASE_OUT },
      { at: Math.max(160, hit * 0.6), transform: "scale(1)", opacity: 1 },
    ]),
    pop: track([
      { at: popFrom, transform: "scale(0.3)", opacity: 0, easing: EASE_OUT },
      { at: popFrom + 90, transform: "scale(0.5)", opacity: 1, easing: EASE_OUT },
      { at: hit, transform: "scale(1)", opacity: 1 },
    ]),
  };
  // Two beats from the name's step: a swell and back to exactly scale(1), eased in and out (a tween, no spring).
  const b0 = hit + 80;
  const b1 = b0 + PURPLE_HEART_BEAT.gapMs;
  tracks.beat = track([
    { at: b0, transform: "scale(1)", easing: EASE_IN_OUT },
    { at: b0 + 140, transform: `scale(${PURPLE_HEART_BEAT.firstScale})`, easing: EASE_IN_OUT },
    { at: b0 + 320, transform: "scale(1)", easing: EASE_IN_OUT },
    { at: b1, transform: "scale(1)", easing: EASE_IN_OUT },
    { at: b1 + 140, transform: `scale(${PURPLE_HEART_BEAT.secondScale})`, easing: EASE_IN_OUT },
    { at: b1 + 320, transform: "scale(1)" },
  ]);
  // Then a few small hearts float up from it, sway a little, grow a little (only grow) and fade.
  const particles: SignatureParticle[] = [];
  const count = light ? PURPLE_HEART_FLOATS.light : PURPLE_HEART_FLOATS.full;
  const stops = light ? [0, 0.3, 1] : [0, 0.2, 0.45, 0.7, 1];
  for (let i = 0; i < count; i++) {
    const id = `float${i}`;
    const side = i % 2 === 0 ? -1 : 1;
    const start = b1 + 160 + i * 110 + Math.round(random() * 60);
    const dur = Math.round(1150 + random() * 350);
    const dx = side * size * (0.04 + random() * 0.14);
    const dy = -size * (0.3 + random() * 0.14);
    const sway = size * (0.015 + random() * 0.02) * side;
    tracks[id] = track(
      stops.map((t) => {
        const rise = 1 - Math.pow(1 - t, 1.6);
        const x = dx * t + sway * Math.sin(t * Math.PI * 2);
        const opacity = t === 0 ? 0 : t >= 1 ? 0 : t <= 0.3 ? 1 : r3(1 - ((t - 0.3) / 0.7) * 0.75);
        return { at: start + t * dur, transform: `translate(${px(x)}, ${px(dy * rise)}) scale(${r3(0.55 + 0.45 * t)})`, opacity };
      }),
    );
    const w = r1(size * (0.11 + random() * 0.05));
    particles.push({
      id,
      shape: "heart",
      color: PURPLE_HEART_PALETTE[i % PURPLE_HEART_PALETTE.length],
      x: r3(0.5 + side * (0.06 + random() * 0.14)),
      y: r3(0.36 + random() * 0.08),
      width: w,
      height: r1(w * 0.94),
    });
  }
  return finish("heart-pop", motion, tracks, particles, hit, hit);
}

function hugPlan(motion: GiftEffectMotion, hit: number): GiftSignaturePlan {
  const light = motion === "light";
  // The arms are there, wide open, from 80 ms; they start closing on the name's step, slowly (eased in and out, the
  // forearms wrapping round a little after the upper arms), squeeze once, and then the glow brightens.
  const shown = 80;
  const visible = 150;
  const closeFrom = Math.max(shown + 120, hit);
  const closed = closeFrom + HUG_ARMS.closeMs[light ? "light" : "full"];
  const squeeze = closed + 150;
  const squeezeEnd = squeeze + HUG_ARMS.squeezeMs;
  // side +1: the start-side arm; -1: the end side (mirrored turns).
  const turn = (side: 1 | -1, openDeg: number, from: number, until: number) =>
    track([
      { at: 0, transform: `rotate(${deg(side * openDeg)})`, opacity: 0, easing: "linear" },
      { at: shown, transform: `rotate(${deg(side * openDeg)})`, opacity: 1, easing: EASE_IN_OUT },
      { at: from, transform: `rotate(${deg(side * openDeg)})`, opacity: 1, easing: EASE_IN_OUT },
      { at: until, transform: "rotate(0deg)", opacity: 1 },
    ]);
  const tracks: Record<string, SignatureTrack> = {
    art: track([
      { at: 0, opacity: 0, easing: EASE_OUT },
      { at: visible, opacity: 1 },
    ]),
    armStart: turn(1, HUG_ARMS.shoulderDeg, closeFrom, closed - 120),
    armEnd: turn(-1, HUG_ARMS.shoulderDeg, closeFrom, closed - 120),
    foreStart: turn(1, HUG_ARMS.elbowDeg, closeFrom + 80, closed),
    foreEnd: turn(-1, HUG_ARMS.elbowDeg, closeFrom + 80, closed),
    // One squeeze: the arms (and the glow they hold) press in towards the glow's centre and come back to exactly
    // scaleX(1), eased in and out (allow-listed in the test as a scale that returns, like the heartbeats).
    squeeze: track([
      { at: squeeze, transform: "scaleX(1)", easing: EASE_IN_OUT },
      { at: squeeze + Math.round(HUG_ARMS.squeezeMs * 0.45), transform: `scaleX(${HUG_ARMS.squeezeScaleX})`, easing: EASE_IN_OUT },
      { at: squeezeEnd, transform: "scaleX(1)" },
    ]),
    // The glow is soft while the arms close and brightens after the squeeze (only grows, only brightens).
    glow: track([
      { at: 0, transform: "scale(0.86)", opacity: 0, easing: EASE_OUT },
      { at: visible + 60, transform: "scale(0.9)", opacity: 0.75, easing: EASE_IN_OUT },
      { at: squeeze + 150, transform: "scale(0.9)", opacity: 0.75, easing: EASE_OUT },
      { at: squeezeEnd + 300, transform: "scale(1)", opacity: 1 },
    ]),
  };
  if (!light) {
    tracks.bloom = track([
      { at: squeeze + 120, transform: "scale(0.6)", opacity: 0, easing: EASE_OUT },
      { at: squeeze + 380, transform: "scale(0.95)", opacity: 0.7, easing: EASE_IN_OUT },
      { at: squeezeEnd + 650, transform: "scale(1.3)", opacity: 0 },
    ]);
  }
  // arrivedMs: the gift is fully visible (arms open) by 150 ms; the arms then close over the name's step.
  return finish("hug", motion, tracks, [], hit, visible);
}

function bloomPlan(motion: GiftEffectMotion, hit: number, size: number): GiftSignaturePlan {
  const light = motion === "light";
  const petals = (from: number, until: number, turn: number) =>
    track([
      { at: from, transform: `rotate(${deg(turn)}) scale(0.2)`, opacity: 0, easing: EASE_OUT },
      { at: from + 120, transform: `rotate(${deg(turn * 0.82)}) scale(0.36)`, opacity: 1, easing: EASE_OUT },
      { at: until, transform: "rotate(0deg) scale(1)", opacity: 1 },
    ]);
  const tracks: Record<string, SignatureTrack> = {
    art: track([
      { at: 0, transform: `translateY(${px(size * 0.05)})`, opacity: 0, easing: EASE_OUT },
      { at: Math.max(160, hit * 0.6), transform: "translateY(0px)", opacity: 1 },
    ]),
    center: track([
      { at: Math.round(hit * 0.2), transform: "scale(0.45)", opacity: 0, easing: EASE_OUT },
      { at: Math.round(hit * 0.2) + 120, transform: "scale(0.55)", opacity: 1, easing: EASE_OUT },
      { at: hit + 150, transform: "scale(1)", opacity: 1 },
    ]),
    // The petals open: the back ring, then the front ring, each growing and turning into place.
    petalsBack: petals(Math.round(hit * 0.3), hit + 450, -40),
    petalsFront: petals(Math.round(hit * 0.3) + 150, hit + 620, -58),
  };
  if (!light) {
    // Once open, the flower sways once on its stem and comes to rest.
    const s = hit + 720;
    tracks.sway = track([
      { at: s, transform: "rotate(0deg)", easing: EASE_IN_OUT },
      { at: s + 480, transform: "rotate(4deg)", easing: EASE_IN_OUT },
      { at: s + 1020, transform: "rotate(-2.5deg)", easing: EASE_IN_OUT },
      { at: s + 1500, transform: "rotate(0deg)" },
    ]);
  }
  return finish("bloom", motion, tracks, [], hit, hit);
}

/** Good Vibes: how long the sun takes to rise (ms) and how far below its place it starts (in art sizes). */
export const SUN_RISE = { ms: { full: 1000, light: 800 }, travel: 0.3 } as const;

function sunRisePlan(motion: GiftEffectMotion, hit: number, size: number): GiftSignaturePlan {
  const light = motion === "light";
  // The disc and the halo are there at once (opaque by 150 ms) and the sun rises slowly into place from low in the disc
  // (clipped to the disc, so its lower rays never hang out below it), across the name's step, in place before the
  // reveal's last line; its rays keep turning slowly after it has arrived.
  const visible = 150;
  const riseMs = SUN_RISE.ms[light ? "light" : "full"];
  const riseTo = Math.max(riseMs, hit + (light ? 250 : 300));
  const riseFrom = riseTo - riseMs;
  const travel = size * SUN_RISE.travel;
  const tracks: Record<string, SignatureTrack> = {
    art: track([
      { at: 0, opacity: 0, easing: EASE_OUT },
      { at: visible, opacity: 1 },
    ]),
    halo: track([
      { at: 0, transform: "scale(0.75)", opacity: 0, easing: EASE_OUT },
      { at: riseTo + 200, transform: "scale(1)", opacity: 1 },
    ]),
    rise: track([
      { at: riseFrom, transform: `translateY(${px(travel)})`, opacity: 0, easing: "linear" },
      { at: riseFrom + 100, transform: `translateY(${px(travel * 0.95)})`, opacity: 1, easing: "cubic-bezier(0.35, 0.15, 0.35, 1)" },
      { at: riseTo, transform: "translateY(0px)", opacity: 1 },
    ]),
    // The rays turn one way, slowly, slowing to rest well after the sun is in place.
    spin: track(
      light
        ? [
            { at: 0, transform: "rotate(-30deg)", easing: EASE_OUT },
            { at: riseTo + 700, transform: "rotate(0deg)" },
          ]
        : [
            { at: 0, transform: "rotate(-80deg)", easing: EASE_OUT },
            { at: riseTo + 1900, transform: "rotate(0deg)" },
          ],
    ),
  };
  return finish("sun-rise", motion, tracks, [], hit, riseTo);
}

function letterPlan(motion: GiftEffectMotion, hit: number, size: number, random: () => number): GiftSignaturePlan {
  const light = motion === "light";
  const arrive = Math.max(160, Math.round(hit * 0.7));
  // The sealed envelope (flap closed, the tiny purple heart on it) holds still a moment so the seal registers, then opens.
  const opens = hit + LETTER_SEALED_HOLD_MS;
  const fold = opens + 260;
  const unfold = fold + 260;
  const slideFrom = fold + 140;
  const slideTo = slideFrom + 680;
  const tracks: Record<string, SignatureTrack> = {
    art: track([
      { at: 0, transform: `translateY(${px(size * 0.08)})`, opacity: 0, easing: EASE_OUT },
      { at: arrive, transform: "translateY(0px)", opacity: 1 },
    ]),
    // The sealed flap (its rest pose is hidden: the gift ends open) folds up into its hinge...
    flapFront: track([
      { at: 0, transform: "scaleY(1)", opacity: 0, easing: EASE_OUT },
      { at: arrive, transform: "scaleY(1)", opacity: 1 },
      { at: opens, transform: "scaleY(1)", opacity: 1, easing: EASE_IN },
      { at: fold - 20, transform: "scaleY(0.08)", opacity: 1, easing: "linear" },
      { at: fold, transform: "scaleY(0)", opacity: 0 },
    ]),
    // ...and the open flap unfolds above it, behind the note.
    flapBack: track([
      { at: fold, transform: "scaleY(0)", opacity: 0, easing: "linear" },
      { at: fold + 20, transform: "scaleY(0.08)", opacity: 1, easing: EASE_OUT },
      { at: unfold, transform: "scaleY(1)", opacity: 1 },
    ]),
    // The note slides up out of the envelope.
    note: track([
      { at: slideFrom, transform: `translateY(${px(size * 0.18)})`, opacity: 0, easing: EASE_OUT },
      { at: slideFrom + 100, transform: `translateY(${px(size * 0.16)})`, opacity: 1, easing: EASE_OUT },
      { at: slideTo, transform: "translateY(0px)", opacity: 1 },
    ]),
  };
  const particles: SignatureParticle[] = [];
  if (!light) {
    // A light sparkle round the note's top as it arrives (soft, below full brightness).
    const spots = [
      { x: 0.25, y: 0.16 },
      { x: 0.77, y: 0.12 },
      { x: 0.7, y: 0.33 },
    ];
    spots.forEach((p, i) => {
      const id = `sparkle${i}`;
      const at = slideTo - 220 + i * 130 + Math.round(random() * 40);
      tracks[id] = track([
        { at, transform: "rotate(0deg) scale(0.3)", opacity: 0, easing: EASE_OUT },
        { at: at + 220, transform: "rotate(30deg) scale(1)", opacity: 0.9, easing: EASE_IN_OUT },
        { at: at + 620, transform: "rotate(60deg) scale(1)", opacity: 0 },
      ]);
      const w = r1(size * (i === 1 ? 0.13 : 0.1));
      particles.push({ id, shape: "sparkle", color: LETTER_SPARKLE_COLORS[i % LETTER_SPARKLE_COLORS.length], x: p.x, y: p.y, width: w, height: w });
    });
  }
  return finish("letter", motion, tracks, particles, hit, arrive);
}

const SEEDS: Record<GiftSignatureKind, number> = {
  wave: 1,
  "high-five": 2,
  "balloon-release": 0x5ba11,
  "confetti-rise": 0xc0ff37,
  heartbeat: 0x4ea7,
  "shooting-stars": 0x57a75,
  "heart-pop": 0x9e4a7,
  hug: 0x4a6,
  bloom: 0xb100,
  "sun-rise": 0x5a7,
  letter: 0x1e77e,
};

/**
 * The signature motion of a reveal: from the kind, the tier's effect plan (which already says still / light / full)
 * and the art's size in px (particle sizes and travel are in px). Same inputs, same plan.
 */
export function giftSignaturePlan(kind: GiftSignatureKind, effect: GiftEffectPlan, size: number): GiftSignaturePlan {
  if (effect.motion === "still") return stillPlan(kind, effect.durationMs);
  const hit = signatureCueMs(effect);
  const random = seededRandom(SEEDS[kind]);
  switch (kind) {
    case "wave":
      return wavePlan(effect.motion, hit, size);
    case "high-five":
      return highFivePlan(effect.motion, hit, size);
    case "balloon-release":
      return balloonPlan(effect.motion, hit, size, random, effect.tier === "COMMON");
    case "confetti-rise":
      return confettiPlan(effect.motion, hit, size, random);
    case "heartbeat":
      return heartbeatPlan(effect.motion, hit, size, effect.tier === "COMMON");
    case "shooting-stars":
      return shootingStarsPlan(effect.motion, hit, size, random, effect.tier === "COMMON");
    case "heart-pop":
      return heartPopPlan(effect.motion, hit, size, random);
    case "hug":
      return hugPlan(effect.motion, hit);
    case "bloom":
      return bloomPlan(effect.motion, hit, size);
    case "sun-rise":
      return sunRisePlan(effect.motion, hit, size);
    case "letter":
      return letterPlan(effect.motion, hit, size, random);
  }
}
