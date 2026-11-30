import { useId, type ReactNode } from "react";
import { LIKE_HEART_BODY_STOPS, LIKE_HEART_PATH } from "@/components/like-heart-art";

// The art of the five free "kind words" added 2026-11-30 (Purple Heart, Warm Hug, Little Sunflower, Good Vibes, Thinking
// of You), drawn in code like the first four (gift-art.tsx): a pastel disc with the drawing on it, a 64x64 box, no text,
// no emoji, no image file, no filter. Each drawing is made of named parts so the same shapes serve twice:
// - GiftArt draws a gift's still parts in one <svg> (FREE_ART_STILL), everywhere a gift is shown (picker, chat card,
//   profile, history, the open screen's poster);
// - GiftSignatureMotion (the reveal) stacks the parts as separate full-size layers (FreeArtLayer) and animates each one
//   (src/lib/gift-signature-motion.ts), ending on the gift's final pose.
// Every part shares the 64x64 box, so stacked layers line up exactly. Gradient ids carry a useId prefix, so several
// copies on one page never share an id. Decorative (aria-hidden): the gift's name is what a screen reader gets.

export const FREE_ART_KEYS = ["purple-heart", "warm-hug", "little-sunflower", "good-vibes", "thinking-of-you"] as const;
export type FreeArtKey = (typeof FREE_ART_KEYS)[number];

export type FreeArtPart =
  | "heart-bg"
  | "heart-accents"
  | "heart"
  | "hug-bg"
  | "hug-glow"
  | "hug-bloom"
  | "hug-body"
  | "hug-upper-start"
  | "hug-fore-start"
  | "hug-upper-end"
  | "hug-fore-end"
  | "flower-bg"
  | "flower-stem"
  | "flower-petals-back"
  | "flower-petals-front"
  | "flower-center"
  | "sun-bg"
  | "sun-halo"
  | "sun-rays"
  | "sun-face"
  | "letter-back"
  | "letter-flap-open"
  | "letter-note"
  | "letter-front"
  | "letter-flap-closed";

/** The parts GiftArt draws, bottom to top: the gift as it looks in the picker, a chat card or a profile. */
export const FREE_ART_STILL: Readonly<Record<FreeArtKey, readonly FreeArtPart[]>> = {
  "purple-heart": ["heart-bg", "heart-accents", "heart"],
  // Someone holding the glow to their chest: body and head, the glow, then each arm (upper arm, forearm with its hand);
  // the end-side forearm crosses over the start-side one.
  "warm-hug": ["hug-bg", "hug-body", "hug-glow", "hug-upper-start", "hug-fore-start", "hug-upper-end", "hug-fore-end"],
  "little-sunflower": ["flower-bg", "flower-stem", "flower-petals-back", "flower-petals-front", "flower-center"],
  "good-vibes": ["sun-bg", "sun-halo", "sun-rays", "sun-face"],
  // Sealed: the flap closed over the note, the tiny purple heart on its tip.
  "thinking-of-you": ["letter-back", "letter-front", "letter-flap-closed"],
};

const FREE_KEYS: ReadonlySet<string> = new Set(FREE_ART_KEYS);
export function isFreeArtKey(key: string): key is FreeArtKey {
  return FREE_KEYS.has(key);
}

/** The like heart's outline at scale `s`, centred on (cx, cy) (its 32x30 box's centre is about (16, 15.15)). */
const heartAt = (cx: number, cy: number, s: number) => `translate(${r2(cx - 16 * s)} ${r2(cy - 15.15 * s)}) scale(${s})`;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** A small solid heart (a 6.8 x 6.4 box centred on 0,0) for accents and the floating hearts. */
export const SMALL_HEART_PATH = "M0 3.2C0 3.2-3.4 1.2-3.4-1-3.4-2.2-2.5-3-1.6-3-.9-3-.3-2.6 0-2 .3-2.6.9-3 1.6-3 2.5-3 3.4-2.2 3.4-1 3.4 1.2 0 3.2 0 3.2Z";

/** The like heart, glossy purple: body, darker lower edge, highlight. `glow` adds its soft purple glow and shadow. */
function GlossyHeart({ id, cx, cy, s, glow }: { id: (n: string) => string; cx: number; cy: number; s: number; glow: boolean }) {
  return (
    <>
      <defs>
        <radialGradient id={id("body")} cx="35%" cy="28%" r="85%">
          {LIKE_HEART_BODY_STOPS.map((stop) => (
            <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
          ))}
        </radialGradient>
        <linearGradient id={id("edge")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.55" stopColor="#2a0b5c" stopOpacity="0" />
          <stop offset="1" stopColor="#2a0b5c" stopOpacity="0.5" />
        </linearGradient>
        <radialGradient id={id("shine")}>
          <stop offset="0" stopColor="#fff" stopOpacity="0.9" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        {glow && (
          <radialGradient id={id("glow")}>
            <stop offset="0.3" stopColor="#a050f0" stopOpacity="0.45" />
            <stop offset="1" stopColor="#a050f0" stopOpacity="0" />
          </radialGradient>
        )}
        {glow && (
          <radialGradient id={id("shadow")}>
            <stop offset="0" stopColor="#280a50" stopOpacity="0.3" />
            <stop offset="1" stopColor="#280a50" stopOpacity="0" />
          </radialGradient>
        )}
      </defs>
      <g transform={heartAt(cx, cy, s)}>
        {glow && <ellipse cx="16" cy="15" rx="20" ry="19" fill={`url(#${id("glow")})`} />}
        {glow && <ellipse cx="16" cy="30.6" rx="10" ry="2.6" fill={`url(#${id("shadow")})`} />}
        <path d={LIKE_HEART_PATH} fill={`url(#${id("body")})`} />
        <path d={LIKE_HEART_PATH} fill={`url(#${id("edge")})`} />
        <ellipse cx="9.6" cy="8" rx="4.6" ry="2.7" transform="rotate(-32 9.6 8)" fill={`url(#${id("shine")})`} />
        <ellipse cx="22.6" cy="6.4" rx="1.3" ry="0.8" transform="rotate(-25 22.6 6.4)" fill="#fff" opacity="0.55" />
      </g>
    </>
  );
}

const disc = (fill: string) => <circle cx="32" cy="32" r="30" fill={fill} />;

// Little Sunflower geometry: the head's centre, two rings of 14 petals (the front ring turned half a petal).
const FLOWER = { x: 32, y: 26 } as const;
const PETAL_BACK = "M0-5C-3.7-7.6-4.1-13.2 0-17.2 4.1-13.2 3.7-7.6 0-5Z";
const PETAL_FRONT = "M0-5C-3-7.3-3.3-11.9 0-15.1 3.3-11.9 3-7.3 0-5Z";
const PETALS = 14;
/** The seeds of the head: a sunflower's own spiral (golden angle), deterministic. */
const SEEDS = Array.from({ length: 30 }, (_, i) => {
  const r = 1.12 * Math.sqrt(i + 0.5);
  const a = (i * 137.508 * Math.PI) / 180;
  return { x: r2(FLOWER.x + r * Math.cos(a)), y: r2(FLOWER.y + r * Math.sin(a)) };
});

// Good Vibes: 12 rays round the sun (long and short in turn). The sun is drawn at 0.9 round the centre, so the peach
// halo and a little of the disc show round its rays like the other kind words' margins.
const SUN_SCALE = "translate(32 32) scale(0.9) translate(-32 -32)";
const RAY_LONG = "M-3.3-16.6 0-27 3.3-16.6Z";
const RAY_SHORT = "M-2.9-16.6 0-23.4 2.9-16.6Z";

// Warm Hug: a person in a warm honey sweater holding a lavender glow to their chest. Each arm is two parts that turn on
// their own (the reveal opens the arms wide, then wraps them round the glow): the upper arm from the shoulder down the
// side of the glow to the elbow, and the forearm from the elbow across the glow's lower half to the cuff and a mitten
// hand with its thumb. The end-side arm mirrors the start-side one and crosses in front of it. HUG_* pivots in
// gift-signature-motion.ts are these points in the 64 box (shoulder 17.6,30.6; elbow 14.8,47.4; glow centre 32,36.4).
const HUG_GLOW = { x: 32, y: 36.4 } as const;
const HUG_UPPER = "M17.6 30.6C14.8 34.4 13.8 41 14.8 47.4";
const HUG_FORE = "M14.8 47.4C18.4 50.6 26 49.4 33.6 42.4";
const HUG_CUFF = "M29.9 45.4C31.2 44.5 32.5 43.5 33.6 42.4";
const HUG_SLEEVE = { line: "#A95A18", light: "#F6B061", deep: "#E8892E", cuff: "#FFE3B8", width: 5.6 } as const;
const HUG_SKIN = { fill: "#FFD7BC", line: "#C4805A" } as const;
/** The same path drawn for the end side (x mirrored about the box's centre line). */
const mirrorX = (d: string) => d.replace(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g, (_, x: string, y: string) => `${r2(64 - Number(x))} ${y}`);

/** One sleeve stroke (outline, then the knit colour). */
function Sleeve({ d, fill }: { d: string; fill: string }) {
  return (
    <>
      <path d={d} stroke={HUG_SLEEVE.line} strokeWidth={HUG_SLEEVE.width + 1.5} strokeLinecap="round" fill="none" />
      <path d={d} stroke={fill} strokeWidth={HUG_SLEEVE.width} strokeLinecap="round" fill="none" />
    </>
  );
}

/** One part, its own gradients included; `id` makes its gradient ids unique. */
export function freeArtPart(part: FreeArtPart, id: (name: string) => string): ReactNode {
  switch (part) {
    // ---------- Purple Heart ----------
    case "heart-bg":
      return disc("#F3E8FF");
    case "heart-accents":
      return (
        <>
          <path d={SMALL_HEART_PATH} transform="translate(50.5 16.5) scale(1.1) rotate(14)" fill="#C08AF5" />
          <path d={SMALL_HEART_PATH} transform="translate(13.5 19) scale(0.78) rotate(-16)" fill="#D6B2FB" />
          <path d={SMALL_HEART_PATH} transform="translate(53 41) scale(0.62) rotate(10)" fill="#B57BEF" opacity="0.85" />
        </>
      );
    case "heart":
      return <GlossyHeart id={id} cx={32} cy={33.4} s={1.14} glow />;

    // ---------- Warm Hug ----------
    case "hug-bg":
      return disc("#FFEFE6");
    case "hug-body":
      return (
        <>
          <defs>
            <linearGradient id={id("knit")} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#F6BD7F" />
              <stop offset="1" stopColor="#EE9E4E" />
            </linearGradient>
          </defs>
          <path
            d="M13.4 50.5C11.6 44 12 36 14.4 31 16.6 26.6 21 24.8 26 24.4H38C43 24.8 47.4 26.6 49.6 31 52 36 52.4 44 50.6 50.5 49.6 54 46.8 55.6 42.6 55.6H21.4C17.2 55.6 14.4 54 13.4 50.5Z"
            fill={`url(#${id("knit")})`}
            stroke={HUG_SLEEVE.line}
            strokeWidth="0.9"
          />
          {/* The head, eyes closed in a smile, a little blush. */}
          <circle cx="32" cy="17" r="6.8" fill={HUG_SKIN.fill} stroke={HUG_SKIN.line} strokeWidth="0.8" />
          <g stroke="#8A4B2C" strokeWidth="0.9" strokeLinecap="round" fill="none">
            <path d="M29.3 16.6q1.1-1.1 2.2 0" />
            <path d="M32.5 16.6q1.1-1.1 2.2 0" />
            <path d="M30.5 19.1q1.5 1.3 3 0" />
          </g>
          <ellipse cx="28.7" cy="18.7" rx="1.2" ry="0.75" fill="#FF9C80" opacity="0.55" />
          <ellipse cx="35.3" cy="18.7" rx="1.2" ry="0.75" fill="#FF9C80" opacity="0.55" />
        </>
      );
    case "hug-glow":
      return (
        <>
          <defs>
            <radialGradient id={id("halo")}>
              <stop offset="0" stopColor="#F4ECFF" stopOpacity="0.95" />
              <stop offset="0.55" stopColor="#C2A6F6" stopOpacity="0.75" />
              <stop offset="1" stopColor="#C2A6F6" stopOpacity="0" />
            </radialGradient>
            <radialGradient id={id("orb")} cx="40%" cy="36%" r="70%">
              <stop offset="0" stopColor="#FBF7FF" />
              <stop offset="0.5" stopColor="#CDB5FA" />
              <stop offset="1" stopColor="#9C7AE8" />
            </radialGradient>
          </defs>
          <circle cx={HUG_GLOW.x} cy={HUG_GLOW.y} r="13" fill={`url(#${id("halo")})`} />
          <circle cx={HUG_GLOW.x} cy={HUG_GLOW.y} r="9.6" fill={`url(#${id("orb")})`} stroke="#8F6FDA" strokeWidth="0.6" />
        </>
      );
    case "hug-bloom":
      return (
        <>
          <defs>
            <radialGradient id={id("bloom")}>
              <stop offset="0" stopColor="#fff" stopOpacity="0.95" />
              <stop offset="0.35" stopColor="#E9DCFF" stopOpacity="0.8" />
              <stop offset="1" stopColor="#C4A6FF" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx={HUG_GLOW.x} cy={HUG_GLOW.y} r="17" fill={`url(#${id("bloom")})`} />
        </>
      );
    case "hug-upper-start":
    case "hug-upper-end": {
      const start = part === "hug-upper-start";
      return (
        <>
          <defs>
            <linearGradient id={id("sleeve")} x1={start ? "0" : "1"} y1="0" x2={start ? "1" : "0"} y2="1">
              <stop offset="0" stopColor={HUG_SLEEVE.light} />
              <stop offset="1" stopColor={HUG_SLEEVE.deep} />
            </linearGradient>
          </defs>
          <Sleeve d={start ? HUG_UPPER : mirrorX(HUG_UPPER)} fill={`url(#${id("sleeve")})`} />
        </>
      );
    }
    case "hug-fore-start":
    case "hug-fore-end": {
      const start = part === "hug-fore-start";
      const side = start ? 1 : -1;
      const hx = start ? 35.8 : 64 - 35.8;
      return (
        <>
          <defs>
            <linearGradient id={id("sleeve")} x1={start ? "0" : "1"} y1="0" x2={start ? "1" : "0"} y2="1">
              <stop offset="0" stopColor={HUG_SLEEVE.light} />
              <stop offset="1" stopColor={HUG_SLEEVE.deep} />
            </linearGradient>
          </defs>
          <Sleeve d={start ? HUG_FORE : mirrorX(HUG_FORE)} fill={`url(#${id("sleeve")})`} />
          {/* The cuff, then a soft mitten hand with its thumb up, resting on the glow. */}
          <path d={start ? HUG_CUFF : mirrorX(HUG_CUFF)} stroke={HUG_SLEEVE.line} strokeWidth={HUG_SLEEVE.width + 1.6} fill="none" />
          <path d={start ? HUG_CUFF : mirrorX(HUG_CUFF)} stroke={HUG_SLEEVE.cuff} strokeWidth={HUG_SLEEVE.width + 0.2} fill="none" />
          <g transform={`translate(${hx} 40.2) rotate(${side * -44}) scale(${side} 1)`} fill={HUG_SKIN.fill}>
            <ellipse rx="3.5" ry="2.9" stroke={HUG_SKIN.line} strokeWidth="0.8" />
            <ellipse cx="-1.3" cy="-2.5" rx="1.3" ry="2" transform="rotate(-24 -1.3 -2.5)" stroke={HUG_SKIN.line} strokeWidth="0.8" />
            <ellipse cx="-0.5" cy="-0.8" rx="1.6" ry="1.2" />
          </g>
        </>
      );
    }

    // ---------- Little Sunflower ----------
    case "flower-bg":
      return disc("#E7F3FF");
    case "flower-stem":
      return (
        <>
          <defs>
            <linearGradient id={id("leaf")} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#93D46F" />
              <stop offset="1" stopColor="#3C8C34" />
            </linearGradient>
          </defs>
          <path d="M32 30C32.6 40 31.4 50 32 59.4" stroke="#3E8E35" strokeWidth="2.8" strokeLinecap="round" fill="none" />
          <path d="M32 50C26.8 51.6 21 49.4 18 43.8 23.8 41.8 29.4 44.4 32 50Z" fill={`url(#${id("leaf")})`} />
          <path d="M31.4 49.6C27 47.8 23 46 19.6 44.4" stroke="#2D7428" strokeWidth="0.7" fill="none" opacity="0.6" />
          <path d="M32.2 45.4C36.4 45.8 41.8 43.2 44.4 38.4 39.2 36.8 34.6 39.6 32.2 45.4Z" fill={`url(#${id("leaf")})`} />
          <path d="M32.8 44.8C36.4 43 40.2 40.8 43.4 38.8" stroke="#2D7428" strokeWidth="0.7" fill="none" opacity="0.6" />
        </>
      );
    case "flower-petals-back":
    case "flower-petals-front": {
      const back = part === "flower-petals-back";
      return (
        <>
          <defs>
            <radialGradient id={id("petal")} gradientUnits="userSpaceOnUse" cx={FLOWER.x} cy={FLOWER.y} r={back ? 17.2 : 15.1}>
              <stop offset="0.3" stopColor={back ? "#D88200" : "#F2A000"} />
              <stop offset={back ? 1 : 0.72} stopColor={back ? "#F6B400" : "#FFD43B"} />
              {!back && <stop offset="1" stopColor="#FFE98A" />}
            </radialGradient>
          </defs>
          <g transform={`translate(${FLOWER.x} ${FLOWER.y})`} fill={`url(#${id("petal")})`} stroke={back ? "#C77700" : "#E39A00"} strokeWidth="0.45">
            {Array.from({ length: PETALS }, (_, i) => (
              <path key={i} d={back ? PETAL_BACK : PETAL_FRONT} transform={`rotate(${r2((i + (back ? 0 : 0.5)) * (360 / PETALS))})`} />
            ))}
          </g>
        </>
      );
    }
    case "flower-center":
      return (
        <>
          <defs>
            <radialGradient id={id("seedbed")} cx="42%" cy="38%" r="70%">
              <stop offset="0" stopColor="#8D5726" />
              <stop offset="0.6" stopColor="#5C3413" />
              <stop offset="1" stopColor="#3D210B" />
            </radialGradient>
          </defs>
          <circle cx={FLOWER.x} cy={FLOWER.y} r="7.2" fill={`url(#${id("seedbed")})`} stroke="#3A1F08" strokeWidth="0.7" />
          <g fill="#D9A055" opacity="0.8">
            {SEEDS.map((s, i) => (
              <circle key={i} cx={s.x} cy={s.y} r="0.48" />
            ))}
          </g>
          <ellipse cx="29.6" cy="23.2" rx="2.4" ry="1.3" transform="rotate(-30 29.6 23.2)" fill="#fff" opacity="0.18" />
        </>
      );

    // ---------- Good Vibes ----------
    case "sun-bg":
      return disc("#FFF4EA");
    case "sun-halo":
      return (
        <>
          <defs>
            <radialGradient id={id("halo")}>
              <stop offset="0.42" stopColor="#FFC4A0" stopOpacity="0.95" />
              <stop offset="0.75" stopColor="#FFD3BA" stopOpacity="0.55" />
              <stop offset="1" stopColor="#FFE3D2" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="32" cy="32" r="27.5" fill={`url(#${id("halo")})`} />
        </>
      );
    case "sun-rays":
      return (
        <>
          <defs>
            <radialGradient id={id("ray")} gradientUnits="userSpaceOnUse" cx="32" cy="32" r="27">
              <stop offset="0.6" stopColor="#FFC93C" />
              <stop offset="1" stopColor="#FF9A1F" />
            </radialGradient>
          </defs>
          <g transform={`${SUN_SCALE} translate(32 32)`} fill={`url(#${id("ray")})`} stroke={`url(#${id("ray")})`} strokeWidth="1.4" strokeLinejoin="round">
            {Array.from({ length: 12 }, (_, i) => (
              <path key={i} d={i % 2 === 0 ? RAY_LONG : RAY_SHORT} transform={`rotate(${i * 30})`} />
            ))}
          </g>
        </>
      );
    case "sun-face":
      return (
        <>
          <defs>
            <radialGradient id={id("disc")} cx="40%" cy="34%" r="72%">
              <stop offset="0" stopColor="#FFF2A8" />
              <stop offset="0.55" stopColor="#FFCB3D" />
              <stop offset="1" stopColor="#F4A21E" />
            </radialGradient>
          </defs>
          <g transform={SUN_SCALE}>
            <circle cx="32" cy="32" r="15.4" fill={`url(#${id("disc")})`} stroke="#E8901A" strokeWidth="0.8" />
            <ellipse cx="26.4" cy="24.6" rx="4.2" ry="2.2" transform="rotate(-28 26.4 24.6)" fill="#fff" opacity="0.45" />
            <g stroke="#7A3D12" strokeWidth="1.8" strokeLinecap="round" fill="none">
              <path d="M24.6 30.6Q27 27.8 29.4 30.6" />
              <path d="M34.6 30.6Q37 27.8 39.4 30.6" />
              <path d="M25.8 35.4Q32 41.4 38.2 35.4" />
            </g>
            <ellipse cx="23.4" cy="35.2" rx="2.5" ry="1.6" fill="#FF8A6B" opacity="0.5" />
            <ellipse cx="40.6" cy="35.2" rx="2.5" ry="1.6" fill="#FF8A6B" opacity="0.5" />
          </g>
        </>
      );

    // ---------- Thinking of You ----------
    case "letter-back":
      return (
        <>
          {disc("#F4ECFF")}
          <rect x="12" y="22.6" width="40" height="26.4" rx="3.5" fill="#A985DD" />
        </>
      );
    case "letter-flap-open":
      return (
        <>
          <defs>
            <linearGradient id={id("inner")} x1="0" y1="1" x2="0" y2="0">
              <stop offset="0" stopColor="#B994EA" />
              <stop offset="1" stopColor="#D8C3F8" />
            </linearGradient>
          </defs>
          <path d="M12.6 22.6 32 6.6 51.4 22.6Z" fill={`url(#${id("inner")})`} stroke={`url(#${id("inner")})`} strokeWidth="1.2" strokeLinejoin="round" />
        </>
      );
    case "letter-note":
      return (
        <>
          <rect x="17" y="11" width="30" height="25" rx="2" fill="#FFFFFF" stroke="#E2D4F8" strokeWidth="0.8" />
          <GlossyHeart id={id} cx={32} cy={17.6} s={0.24} glow={false} />
          <g stroke="#D3C1F2" strokeWidth="1.3" strokeLinecap="round">
            <path d="M21.6 24.6H42.4" />
            <path d="M23.4 28.6H40.6" />
            <path d="M27 32.6H37" />
          </g>
        </>
      );
    case "letter-front":
      return (
        <>
          <defs>
            <linearGradient id={id("front")} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#E7D8FC" />
              <stop offset="1" stopColor="#CBAFF3" />
            </linearGradient>
          </defs>
          <path d="M12 22.6 32 37 52 22.6V45.5A3.5 3.5 0 0 1 48.5 49H15.5A3.5 3.5 0 0 1 12 45.5Z" fill={`url(#${id("front")})`} />
          <path d="M13.2 48 28.6 35.6M50.8 48 35.4 35.6" stroke="#B693EA" strokeWidth="0.9" strokeLinecap="round" opacity="0.8" />
        </>
      );
    case "letter-flap-closed":
      return (
        <>
          <defs>
            <linearGradient id={id("flap")} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#D9C3F9" />
              <stop offset="1" stopColor="#BD9CEE" />
            </linearGradient>
          </defs>
          <path d="M12.6 22.6 32 38.4 51.4 22.6Z" fill={`url(#${id("flap")})`} stroke={`url(#${id("flap")})`} strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M13 23.4 32 38.9 51 23.4" stroke="#9D77D7" strokeWidth="0.8" strokeLinejoin="round" fill="none" opacity="0.55" />
          <GlossyHeart id={(n) => id(`seal-${n}`)} cx={32} cy={35.4} s={0.29} glow={false} />
        </>
      );
  }
}

/** A gift's still picture: its parts in one svg (GiftArt passes its own svg props). */
export function FreeArtStill({ assetKey, uid }: { assetKey: FreeArtKey; uid: string }) {
  return <>{FREE_ART_STILL[assetKey].map((part) => <g key={part}>{freeArtPart(part, (n) => `fa-${uid}-${part}-${n}`)}</g>)}</>;
}

/** One part as a full-size layer of its own (the reveal stacks these and animates each). */
export function FreeArtLayer({ parts, size }: { parts: readonly FreeArtPart[]; size: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden focusable={false} style={{ display: "block" }}>
      {parts.map((part) => (
        <g key={part}>{freeArtPart(part, (n) => `fl-${uid}-${part}-${n}`)}</g>
      ))}
    </svg>
  );
}
