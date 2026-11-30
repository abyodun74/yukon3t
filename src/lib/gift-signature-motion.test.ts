import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { bezierOvershoots, cssBeziers, keyframesOvershoot } from "@/components/motion-guard";
import { giftEffectPlan, giftRevealTimeline, type GiftEffectMotion } from "@/lib/gift-effect-plan";
import { GIFT_SOUND_DURATION_MS } from "@/lib/gift-sound-plan";
import { GIFT_ITEMS, GIFT_MARKET, GIFT_PRODUCTS, GIFT_TIERS, type GiftTierName } from "@/lib/gifts-data";
import { isFreeGiftProduct } from "@/lib/gifts";
import {
  GIFT_SIGNATURES,
  HEARTBEAT,
  HEARTBEAT_CENTER,
  HEARTBEAT_LINE,
  HIGH_FIVE_REST,
  HIGH_FIVE_SPLIT,
  HUG_ARMS,
  LETTER_HINGE,
  LETTER_SEALED_HOLD_MS,
  PURPLE_HEART_BEAT,
  PURPLE_HEART_FLOATS,
  PURPLE_HEART_PALETTE,
  SIGNATURE_MAX_MS,
  SHOOTING_STARS,
  SHOOTING_STAR_SOURCE,
  SUN_RISE,
  SIGNATURE_PALETTE,
  WAVE_PIVOT,
  giftSignatureFor,
  giftSignaturePlan,
  highFiveClips,
  seededRandom,
  signatureCueMs,
  type GiftSignatureKind,
  type GiftSignaturePlan,
  type SignatureTrack,
} from "@/lib/gift-signature-motion";

// The signature motions of Wave, High five, Birthday Balloons, Confetti, the Heartbeat Note and the Shooting Star: the registry, the plans' determinism,
// their timing against the reveal's timeline (and the tier sound), the reduced-motion and low-end plans, the no-bounce
// rule for every scale they animate, and the High five seam.

const KINDS: GiftSignatureKind[] = [
  "wave",
  "high-five",
  "balloon-release",
  "confetti-rise",
  "heartbeat",
  "shooting-stars",
  "heart-pop",
  "hug",
  "bloom",
  "sun-rise",
  "letter",
];
/** The five free kind words' motions (2026-11-30): a free gift has no tier, so it is revealed like a Common one. */
const FREE_KINDS: GiftSignatureKind[] = ["heart-pop", "hug", "bloom", "sun-rise", "letter"];
const MOTIONS: GiftEffectMotion[] = ["full", "light", "still"];
const SIZES = [150, 190, 240, 280];
const options = (motion: GiftEffectMotion) => ({ reduce: motion === "still", lowEnd: motion === "light" });
const planFor = (kind: GiftSignatureKind, tier: GiftTierName, motion: GiftEffectMotion, size = 190) =>
  giftSignaturePlan(kind, giftEffectPlan(tier, options(motion)), size);
const tierOf = (slug: string): GiftTierName => {
  const product = GIFT_PRODUCTS.find((p) => !p.isBox && p.items[0].slug === slug)!;
  return GIFT_MARKET.find((g) => g.sku === product.sku)!.tier;
};
// Every one-value scale in a track: scale(), scaleX() and scaleY() (the Warm Hug's squeeze and the envelope's flaps).
const scalesOf = (t: SignatureTrack) =>
  t.keyframes.flatMap((k) => [...(k.transform ?? "").matchAll(/\bscale[XY]?\((-?[0-9.]+)\)/g)].map((m) => Number(m[1])));
const end = (t: SignatureTrack) => t.delayMs + t.durationMs * t.iterations;
// Layers that are the art itself (visible from the start, they only move).
const STRUCTURAL = new Set(["art", "swing", "sway", "hover", "beat"]);
/** The same, for one kind's track only (kind/track), with the reason. */
const STRUCTURAL_IN_KIND: Record<string, string> = {
  "sun-rise/spin": "Good Vibes' rays turning: the rays are part of the sun, shown by the rise layer round them",
  "hug/squeeze": "Warm Hug's squeeze: a wrapper round the glow and both arms, which fade in on their own tracks",
};
const isStructural = (kind: GiftSignatureKind, id: string) => STRUCTURAL.has(id) || `${kind}/${id}` in STRUCTURAL_IN_KIND;
/**
 * Tracks whose scale may rise and come back to where it started, with the reason (like KEYFRAME_ALLOW in
 * motion-defaults.test.ts). Each is still a tween (eased keyframes, no spring) and ends exactly at rest.
 */
const SCALE_RETURN_ALLOW: Record<string, string> = {
  "heartbeat/beat":
    "the Heartbeat Note's heartbeat pulse (lub-dub swells that return to exactly scale(1), eased in and out, finite), a rhythm like the like heart's post-heart-pulse, not an entrance or a settle",
  "heart-pop/beat":
    "the Purple Heart's two beats (the owner's spec: 'beats twice'; swells that return to exactly scale(1), eased in and out, finite), like the Heartbeat Note's pulse, not an entrance or a settle",
  "hug/squeeze":
    "the Warm Hug's one squeeze (the owner's spec: 'give one squeeze'; the arms and the glow press to scaleX(0.93) and return to exactly scaleX(1), eased in and out, once), a gesture, not an entrance or a settle",
};

function* everyPlan(): Generator<[string, GiftSignaturePlan, GiftTierName, GiftEffectMotion]> {
  for (const kind of KINDS)
    for (const tier of GIFT_TIERS)
      for (const motion of MOTIONS)
        for (const size of SIZES) yield [`${kind}/${tier}/${motion}/${size}`, planFor(kind, tier, motion, size), tier, motion];
}

describe("the registry", () => {
  it("maps exactly the eleven gifts, each an existing catalogue item and a marketplace gift or a free kind word", () => {
    expect(Object.entries(GIFT_SIGNATURES).sort()).toEqual(
      [
        ["birthday-balloons", "balloon-release"],
        ["confetti", "confetti-rise"],
        ["heartbeat-note", "heartbeat"],
        ["high-five", "high-five"],
        ["shooting-star", "shooting-stars"],
        ["wave", "wave"],
        ["purple-heart", "heart-pop"],
        ["warm-hug", "hug"],
        ["little-sunflower", "bloom"],
        ["good-vibes", "sun-rise"],
        ["thinking-of-you", "letter"],
      ].sort(),
    );
    const slugs = new Set<string>(GIFT_ITEMS.map((i) => i.slug));
    for (const [slug, kind] of Object.entries(GIFT_SIGNATURES)) {
      expect(slugs.has(slug), slug).toBe(true);
      const product = GIFT_PRODUCTS.find((p) => !p.isBox && p.items[0].slug === slug)!;
      if (FREE_KINDS.includes(kind!)) {
        // Free: no marketplace entry (no tier, no coin price), sent by sendFreeGift.
        expect(isFreeGiftProduct(product), slug).toBe(true);
        expect(GIFT_MARKET.some((m) => m.sku === product.sku), slug).toBe(false);
      } else {
        expect(tierOf(slug), slug).toBeDefined();
      }
    }
  });

  it("only a single-item gift gets a signature (a box keeps the plain stage)", () => {
    expect(giftSignatureFor([{ slug: "wave" }])).toBe("wave");
    expect(giftSignatureFor([{ slug: "confetti" }])).toBe("confetti-rise");
    expect(giftSignatureFor([{ slug: "wave" }, { slug: "high-five" }])).toBeNull();
    expect(giftSignatureFor([{ slug: "rose" }])).toBeNull();
    expect(giftSignatureFor([])).toBeNull();
  });
});

describe("determinism", () => {
  it("the same inputs give the same plan (no randomness at render time, so server and client markup match)", () => {
    for (const kind of KINDS) {
      for (const motion of MOTIONS) {
        expect(JSON.stringify(planFor(kind, "EPIC", motion))).toBe(JSON.stringify(planFor(kind, "EPIC", motion)));
      }
    }
    const a = seededRandom(42);
    const b = seededRandom(42);
    const seq = Array.from({ length: 20 }, () => a());
    expect(Array.from({ length: 20 }, () => b())).toEqual(seq);
    for (const n of seq) expect(n >= 0 && n < 1).toBe(true);
  });

  it("the plan code never reaches for Math.random, the clock or the DOM", () => {
    const src = readFileSync(path.join(process.cwd(), "src/lib/gift-signature-motion.ts"), "utf8");
    expect(src).not.toMatch(/Math\.random|Date\.now|performance\.now|window\.|document\.|navigator\./);
  });
});

describe("every plan", () => {
  it("animates only transform and opacity, with finite tracks and well-formed keyframes", () => {
    for (const [label, plan] of everyPlan()) {
      for (const [id, t] of Object.entries(plan.tracks)) {
        const where = `${label} ${id}`;
        expect(Number.isInteger(t.iterations) && t.iterations >= 1 && t.iterations <= 3, where).toBe(true);
        expect(t.durationMs, where).toBeGreaterThan(0);
        expect(t.delayMs, where).toBeGreaterThanOrEqual(0);
        expect(t.keyframes[0].offset, where).toBe(0);
        expect(t.keyframes[t.keyframes.length - 1].offset, where).toBe(1);
        for (let i = 1; i < t.keyframes.length; i++) expect(t.keyframes[i].offset, where).toBeGreaterThanOrEqual(t.keyframes[i - 1].offset);
        for (const k of t.keyframes) {
          expect(Object.keys(k).every((key) => ["offset", "transform", "opacity", "easing"].includes(key)), where).toBe(true);
          if (k.opacity !== undefined) expect(k.opacity >= 0 && k.opacity <= 1, where).toBe(true);
          for (const ease of cssBeziers(k.easing ?? "")) expect(bezierOvershoots(ease), `${where} ${k.easing}`).toBe(false);
          expect(k.easing ?? "", where).not.toMatch(/\blinear\(|steps\(/);
        }
      }
    }
    // 11 kinds x 4 tiers x 3 motions x 4 sizes, every keyframe easing checked for overshoot: ~2.5 s alone, more under a
    // full parallel run, so it gets more than the default 5 s.
  }, 20_000);

  it("never overshoots a scale and settles back (the no-bounce rule): every scale only grows or only shrinks", () => {
    for (const [label, plan] of everyPlan()) {
      for (const [id, t] of Object.entries(plan.tracks)) {
        if (SCALE_RETURN_ALLOW[`${plan.kind}/${id}`]) continue;
        expect(keyframesOvershoot(scalesOf(t)), `${label} ${id}: ${scalesOf(t).join(" -> ")}`).toBe(false);
      }
    }
  });

  it("starts every transient layer invisible, so nothing shows before its moment (fill: backwards)", () => {
    for (const [label, plan] of everyPlan()) {
      for (const [id, t] of Object.entries(plan.tracks)) {
        if (isStructural(plan.kind, id)) continue;
        expect(t.keyframes[0].opacity, `${label} ${id}`).toBe(0);
      }
    }
  });

  it("gives every particle a track of its own", () => {
    for (const [label, plan] of everyPlan()) {
      const ids = plan.particles.map((p) => p.id);
      expect(new Set(ids).size, label).toBe(ids.length);
      for (const id of ids) expect(plan.tracks[id], `${label} ${id}`).toBeDefined();
    }
  });

  it("fits the reveal: the key beat lands on the name's step (the sound's hit), the art is in place before the last line, and it all ends within the tier's score", () => {
    for (const [label, plan, tier, motion] of everyPlan()) {
      const effect = giftEffectPlan(tier, options(motion));
      const timeline = giftRevealTimeline(effect, { hasMessage: false });
      const nameStep = timeline.steps.find((s) => s.step === "name")!.delayMs;
      expect(signatureCueMs(effect), label).toBe(nameStep);
      if (motion !== "still") expect(plan.keyBeatMs, label).toBe(nameStep);
      expect(plan.arrivedMs, label).toBeLessThanOrEqual(timeline.doneMs);
      expect(plan.endMs, label).toBe(Math.max(...Object.values(plan.tracks).map(end)));
      expect(plan.endMs, label).toBeLessThanOrEqual(SIGNATURE_MAX_MS);
      expect(plan.endMs, label).toBeLessThanOrEqual(GIFT_SOUND_DURATION_MS[tier]);
    }
  });

  it("each gift's own tier: Wave, High five and Confetti are Common, Birthday Balloons Epic, the Heartbeat Note and the Shooting Star Rare", () => {
    expect(["wave", "high-five", "confetti", "birthday-balloons", "heartbeat-note", "shooting-star"].map(tierOf)).toEqual([
      "COMMON",
      "COMMON",
      "COMMON",
      "EPIC",
      "RARE",
      "RARE",
    ]);
  });
});

describe("reduced motion and low-end devices", () => {
  it("reduced motion: the final pose with one 300-400 ms fade, no particles, no swing", () => {
    for (const kind of KINDS) {
      for (const tier of GIFT_TIERS) {
        const plan = planFor(kind, tier, "still");
        expect(Object.keys(plan.tracks)).toEqual(["art"]);
        expect(plan.particles).toEqual([]);
        const fade = plan.tracks.art;
        expect(fade.delayMs).toBe(0);
        expect(fade.durationMs).toBeGreaterThanOrEqual(300);
        expect(fade.durationMs).toBeLessThanOrEqual(400);
        expect(fade.keyframes.map((k) => k.opacity)).toEqual([0, 1]);
        expect(fade.keyframes.every((k) => k.transform === undefined)).toBe(true);
      }
    }
  });

  it("a low-end device: fewer particles, no 3D flutter, no hover or sway, no motion lines, a shorter swing", () => {
    for (const kind of KINDS) {
      const full = planFor(kind, "EPIC", "full");
      const light = planFor(kind, "EPIC", "light");
      expect(light.particles.length).toBeLessThanOrEqual(full.particles.length);
      expect(Object.keys(light.tracks).length).toBeLessThanOrEqual(Object.keys(full.tracks).length);
      expect(JSON.stringify(light.tracks)).not.toMatch(/rotate[XY]\(/);
      for (const id of ["hover", "sway", "linesEnd", "linesStart"]) expect(light.tracks[id]).toBeUndefined();
      expect(light.endMs).toBeLessThanOrEqual(full.endMs);
    }
    expect(planFor("confetti-rise", "COMMON", "full").particles).toHaveLength(32);
    expect(planFor("confetti-rise", "COMMON", "light").particles).toHaveLength(12);
    expect(planFor("high-five", "COMMON", "light").particles).toHaveLength(0);
  });
});

describe("Wave", () => {
  it("swings around the wrist with decaying amplitude (+-18deg down to +-6deg) over about 1.8 s, ending at rest", () => {
    const swing = planFor("wave", "COMMON", "full").tracks.swing;
    const angles = swing.keyframes.map((k) => Number(k.transform!.match(/rotate\((-?[0-9.]+)deg\)/)![1]));
    expect(angles[0]).toBe(0);
    expect(angles[angles.length - 1]).toBe(0);
    const extremes = angles.slice(1, -1);
    expect(extremes.length).toBeGreaterThanOrEqual(3);
    expect(Math.abs(extremes[0])).toBe(18);
    expect(Math.abs(extremes[extremes.length - 1])).toBe(6);
    for (let i = 1; i < extremes.length; i++) {
      expect(Math.sign(extremes[i])).toBe(-Math.sign(extremes[i - 1]));
      expect(Math.abs(extremes[i])).toBeLessThan(Math.abs(extremes[i - 1]));
    }
    expect(swing.durationMs).toBeGreaterThanOrEqual(1500);
    expect(swing.durationMs).toBeLessThanOrEqual(2000);
    expect(swing.iterations).toBe(1);
    // The pivot is low, at the forearm in the cuff, not the middle of the picture.
    expect(WAVE_PIVOT.y).toBeGreaterThanOrEqual(0.7);
  });
});

describe("High five", () => {
  it("the two clips cover the art exactly once: they meet at the split with no gap and no overlap", () => {
    const clips = highFiveClips();
    expect(clips.startWidth + clips.endWidth).toBe(100);
    expect(clips.startWidth).toBe(HIGH_FIVE_SPLIT * 100);
    const startRight = Number(clips.start.match(/^inset\(0% ([0-9.]+)% 0% 0%\)$/)![1]);
    const endLeft = Number(clips.end.match(/^inset\(0% 0% 0% ([0-9.]+)%\)$/)![1]);
    // The start half shows [0, 100 - startRight), the end half [endLeft, 100): the same line.
    expect(100 - startRight).toBe(endLeft);
    for (const split of [0.25, 0.5, 0.51, 0.333]) {
      const c = highFiveClips(split);
      expect(c.startWidth + c.endWidth).toBeCloseTo(100, 6);
    }
  });

  it("the halves come in from opposite sides and are both at rest (identity) at the impact, on the name's step", () => {
    for (const motion of ["full", "light"] as const) {
      const plan = planFor("high-five", "COMMON", motion);
      const { halfStart, halfEnd, art } = plan.tracks;
      const x0 = (t: SignatureTrack) => Number(t.keyframes[0].transform!.match(/translateX\((-?[0-9.]+)px\)/)![1]);
      expect(x0(halfStart)).toBeLessThan(0);
      expect(x0(halfEnd)).toBeGreaterThan(0);
      expect(x0(halfStart)).toBe(-x0(halfEnd));
      for (const t of [halfStart, halfEnd]) {
        const atImpact = t.keyframes.filter((k) => t.delayMs + k.offset * t.durationMs >= plan.keyBeatMs);
        expect(atImpact.length).toBeGreaterThan(0);
        for (const k of atImpact) expect(k.transform).toBe(HIGH_FIVE_REST);
      }
      // The whole art takes over on the very frame the halves go: same end, so no blink and no double image.
      expect(end(art)).toBe(end(halfStart));
      expect(end(art)).toBe(end(halfEnd));
      expect(art.keyframes.every((k) => k.opacity === 0)).toBe(true);
      expect(plan.arrivedMs).toBe(end(art));
    }
  });

  it("the impact: a flash and a shockwave ring from the contact point, and clap lines with full motion", () => {
    const plan = planFor("high-five", "COMMON", "full");
    expect(plan.tracks.flash.delayMs).toBe(plan.keyBeatMs);
    expect(plan.tracks.ring.delayMs).toBe(plan.keyBeatMs);
    expect(plan.particles.filter((p) => p.shape === "line").length).toBeGreaterThanOrEqual(6);
    // Soft, not a strobe: the flash peaks once and below full opacity.
    expect(Math.max(...plan.tracks.flash.keyframes.map((k) => k.opacity ?? 0))).toBeLessThanOrEqual(0.6);
  });
});

describe("Birthday Balloons", () => {
  it("box in, lid pops, then the bunch grows out of it to full size and the box goes", () => {
    const plan = planFor("balloon-release", "EPIC", "full");
    const { box, lid, art, hover } = plan.tracks;
    expect(lid.keyframes.length).toBeGreaterThanOrEqual(4);
    expect(art.delayMs).toBeGreaterThan(box.delayMs);
    const scales = scalesOf(art);
    expect(scales[0]).toBeLessThanOrEqual(0.2);
    expect(scales[scales.length - 1]).toBe(1);
    for (let i = 1; i < scales.length; i++) expect(scales[i]).toBeGreaterThanOrEqual(scales[i - 1]);
    // Out of the box by the name's step, the box gone once the bunch has settled.
    expect(art.delayMs).toBeLessThan(plan.keyBeatMs);
    expect(box.keyframes[box.keyframes.length - 1].opacity).toBe(0);
    expect(lid.keyframes[lid.keyframes.length - 1].opacity).toBe(0);
    expect(hover.iterations).toBe(2);
    expect(plan.particles.length).toBeGreaterThan(0);
  });
});

describe("Confetti", () => {
  it("launches from the bottom, rises, flutters in 3D and fades near the top, in the palette", () => {
    const plan = planFor("confetti-rise", "COMMON", "full");
    for (const p of plan.particles) {
      expect(p.y).toBeGreaterThanOrEqual(1);
      expect(SIGNATURE_PALETTE as readonly string[]).toContain(p.color);
      const t = plan.tracks[p.id];
      const last = t.keyframes[t.keyframes.length - 1];
      const dy = Number(last.transform!.match(/translate\((-?[0-9.]+)px, (-?[0-9.]+)px\)/)![2]);
      expect(dy).toBeLessThan(0);
      expect(last.opacity).toBe(0);
      expect(last.transform).toMatch(/rotateX\(/);
    }
    const lanes = plan.particles.map((p) => (p.x < 0.3 ? "start" : p.x > 0.7 ? "end" : "centre"));
    expect(new Set(lanes)).toEqual(new Set(["start", "centre", "end"]));
  });
});

describe("Heartbeat Note", () => {
  it("pulsates from the name's step: smooth lub-dub swells around the note that always come back to exactly rest", () => {
    for (const motion of ["full", "light"] as const) {
      const plan = planFor("heartbeat", "RARE", motion);
      const beat = plan.tracks.beat;
      expect(beat.delayMs).toBe(plan.keyBeatMs);
      const scales = scalesOf(beat);
      expect(scales[0]).toBe(1);
      expect(scales[scales.length - 1]).toBe(1);
      expect(Math.max(...scales)).toBe(HEARTBEAT.lubScale);
      expect(Math.min(...scales)).toBe(1);
      const beats = motion === "full" ? HEARTBEAT.beats.full : HEARTBEAT.beats.light;
      expect(scales.filter((s) => s === HEARTBEAT.lubScale)).toHaveLength(beats);
      expect(scales.filter((s) => s === HEARTBEAT.dubScale)).toHaveLength(beats);
      expect(HEARTBEAT.dubScale).toBeLessThan(HEARTBEAT.lubScale);
      expect(HEARTBEAT.lubScale).toBeLessThanOrEqual(1.12);
      // Every step is eased in and out (a tween), never a spring or a step.
      for (const k of beat.keyframes.slice(0, -1)) expect(k.easing).toBe("cubic-bezier(0.45, 0, 0.55, 1)");
      // Only the beat scales up and back; every other scaled layer (the rings) only grows.
      for (const [id, t] of Object.entries(plan.tracks)) if (id !== "beat") expect(keyframesOvershoot(scalesOf(t)), id).toBe(false);
    }
  });

  it("a glow with every beat, and with full motion a ring and a light along the pulse line per beat", () => {
    const full = planFor("heartbeat", "RARE", "full");
    const ids = Object.keys(full.tracks);
    expect(ids.filter((id) => id.startsWith("ring"))).toHaveLength(HEARTBEAT.beats.full);
    expect(ids.filter((id) => id.startsWith("trace"))).toHaveLength(HEARTBEAT.beats.full);
    expect(Math.max(...full.tracks.glow.keyframes.map((k) => k.opacity ?? 0))).toBeLessThanOrEqual(0.9);
    const light = planFor("heartbeat", "RARE", "light");
    expect(Object.keys(light.tracks).sort()).toEqual(["art", "beat", "glow"]);
    expect(HEARTBEAT_CENTER.x).toBeGreaterThan(0.4);
    expect(HEARTBEAT_LINE.to).toBeGreaterThan(HEARTBEAT_LINE.from);
  });
});

describe("Shooting Star", () => {
  const flight = (t: SignatureTrack) =>
    t.keyframes.map((k) => {
      const m = k.transform!.match(/^rotate\((-?[0-9.]+)deg\) translateY\((-?[0-9.]+)px\)$/)!;
      return { angle: Number(m[1]), y: Number(m[2]), opacity: k.opacity! };
    });

  it("from the name's step, its star shoots several stars UP: each climbs only upward, out past the art, then fades", () => {
    for (const size of SIZES) {
      const plan = planFor("shooting-stars", "RARE", "full", size);
      expect(plan.stars).toHaveLength(SHOOTING_STARS.count.full);
      expect(plan.particles).toEqual([]);
      for (const s of plan.stars) {
        // Launched from the art's own star.
        expect(s).toMatchObject({ x: SHOOTING_STAR_SOURCE.x, y: SHOOTING_STAR_SOURCE.y });
        // Up: never more than 50 degrees off vertical.
        expect(Math.abs(s.angle), s.id).toBeLessThanOrEqual(50);
        const t = plan.tracks[s.id];
        expect(t.delayMs, s.id).toBeGreaterThanOrEqual(plan.keyBeatMs);
        const keys = flight(t);
        // One fixed direction of travel per star, a climb that only goes up (translateY only falls), well past the art.
        expect(new Set(keys.map((k) => k.angle)).size, s.id).toBe(1);
        for (let i = 1; i < keys.length; i++) expect(keys[i].y, s.id).toBeLessThan(keys[i - 1].y);
        expect(-keys[keys.length - 1].y, s.id).toBeGreaterThanOrEqual(size * SHOOTING_STARS.climb.min - 1);
        // Fast off the star, slowing as it climbs (no overshoot, no coming back).
        const firstStep = keys[1].y - keys[0].y;
        const lastStep = keys[keys.length - 1].y - keys[keys.length - 2].y;
        expect(Math.abs(firstStep) / 0.05).toBeGreaterThan(Math.abs(lastStep) / 0.15);
        expect(keys[0].opacity).toBe(0);
        expect(keys[keys.length - 1].opacity).toBe(0);
        expect(Math.max(...keys.map((k) => k.opacity))).toBe(1);
      }
    }
  });

  it("each tail grows out behind its star (only grows, never longer than the way it has come)", () => {
    const size = 190;
    const plan = planFor("shooting-stars", "RARE", "full", size);
    for (const s of plan.stars) {
      const tail = plan.tracks[`${s.id}t`];
      const head = flight(plan.tracks[s.id]);
      expect(tail.delayMs).toBe(plan.tracks[s.id].delayMs);
      expect(tail.durationMs).toBe(plan.tracks[s.id].durationMs);
      const scales = tail.keyframes.map((k) => Number(k.transform!.match(/^scaleY\(([0-9.]+)\)$/)![1]));
      for (let i = 1; i < scales.length; i++) expect(scales[i]).toBeGreaterThanOrEqual(scales[i - 1]);
      expect(scales[scales.length - 1]).toBe(1);
      scales.forEach((sc, i) => expect(sc * s.tail).toBeLessThanOrEqual(-head[i].y + 0.6));
      expect(tail.keyframes[0].opacity).toBe(0);
    }
  });

  it("varied: different angles (both sides of vertical), head sizes, launch gaps and flight times", () => {
    const plan = planFor("shooting-stars", "RARE", "full");
    const angles = plan.stars.map((s) => s.angle);
    expect(angles.some((a) => a < -20)).toBe(true);
    expect(angles.some((a) => a > 0)).toBe(true);
    expect(new Set(angles).size).toBe(angles.length);
    const heads = plan.stars.map((s) => s.head);
    expect(Math.max(...heads) / Math.min(...heads)).toBeGreaterThan(1.3);
    for (const h of heads) expect(h).toBeGreaterThanOrEqual(190 * SHOOTING_STARS.head.min - 0.1);
    const launches = plan.stars.map((s) => plan.tracks[s.id].delayMs);
    for (let i = 1; i < launches.length; i++) expect(launches[i]).toBeGreaterThan(launches[i - 1]);
    expect(new Set(plan.stars.map((s) => plan.tracks[s.id].durationMs)).size).toBeGreaterThan(3);
    // A glint on the star for every launch, soft (below full opacity).
    const glints = plan.tracks.launch.keyframes.filter((k) => (k.opacity ?? 0) > 0);
    expect(glints).toHaveLength(plan.stars.length);
    for (const g of glints) expect(g.opacity).toBeLessThanOrEqual(0.8);
  });

  it("scaled to Rare: a short volley, done in under 5 s; a Common-length score gets fewer stars", () => {
    const plan = planFor("shooting-stars", "RARE", "full");
    expect(plan.endMs).toBeLessThan(5000);
    expect(planFor("shooting-stars", "COMMON", "full").stars).toHaveLength(SHOOTING_STARS.count.short);
  });

  it("a low-end device and reduced motion: no stars at all, the art fades in without moving (a still)", () => {
    for (const motion of ["light", "still"] as const) {
      const plan = planFor("shooting-stars", "RARE", motion);
      expect(plan.stars).toEqual([]);
      expect(Object.keys(plan.tracks)).toEqual(["art"]);
      expect(plan.tracks.art.keyframes.every((k) => k.transform === undefined)).toBe(true);
    }
  });

  it("other gifts' plans carry no stars", () => {
    for (const kind of KINDS.filter((k) => k !== "shooting-stars")) {
      for (const motion of MOTIONS) expect(planFor(kind, "RARE", motion).stars, `${kind}/${motion}`).toEqual([]);
    }
  });
});

describe("the five free kind words (2026-11-30)", () => {
  const at = (t: SignatureTrack, k: number) => t.delayMs + t.keyframes[k].offset * t.durationMs;
  const angles = (t: SignatureTrack) => t.keyframes.map((k) => Number(k.transform!.match(/rotate\((-?[0-9.]+)deg\)/)![1]));

  it("all fit a Common reveal (a free gift has no tier): over well within its ~4 s score", () => {
    for (const kind of FREE_KINDS) {
      for (const motion of MOTIONS) {
        expect(planFor(kind, "COMMON", motion).endMs, `${kind}/${motion}`).toBeLessThanOrEqual(GIFT_SOUND_DURATION_MS.COMMON - 500);
      }
    }
  });

  it("Purple Heart: pops in (only grows), beats twice back to exactly rest, then small purple hearts float up and fade", () => {
    for (const motion of ["full", "light"] as const) {
      const plan = planFor("heart-pop", "COMMON", motion);
      const pop = scalesOf(plan.tracks.pop);
      expect(pop[0]).toBeLessThan(0.5);
      expect(pop[pop.length - 1]).toBe(1);
      for (let i = 1; i < pop.length; i++) expect(pop[i]).toBeGreaterThanOrEqual(pop[i - 1]);
      const beat = plan.tracks.beat;
      const scales = scalesOf(beat);
      expect(scales[0]).toBe(1);
      expect(scales[scales.length - 1]).toBe(1);
      expect(scales.filter((v) => v > 1)).toEqual([PURPLE_HEART_BEAT.firstScale, PURPLE_HEART_BEAT.secondScale]);
      expect(Math.max(...scales)).toBeLessThanOrEqual(1.15);
      expect(beat.delayMs).toBeGreaterThanOrEqual(plan.keyBeatMs);
      for (const k of beat.keyframes.slice(0, -1)) expect(k.easing).toBe("cubic-bezier(0.45, 0, 0.55, 1)");
      const hearts = plan.particles;
      expect(hearts).toHaveLength(motion === "full" ? PURPLE_HEART_FLOATS.full : PURPLE_HEART_FLOATS.light);
      for (const h of hearts) {
        expect(h.shape).toBe("heart");
        expect(PURPLE_HEART_PALETTE as readonly string[]).toContain(h.color);
        const t = plan.tracks[h.id];
        // After the second beat, rising only, fading out.
        expect(t.delayMs).toBeGreaterThan(beat.delayMs + PURPLE_HEART_BEAT.gapMs);
        const ys = t.keyframes.map((k) => Number(k.transform!.match(/translate\((-?[0-9.]+)px, (-?[0-9.]+)px\)/)![2]));
        for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeLessThan(ys[i - 1]);
        expect(t.keyframes[t.keyframes.length - 1].opacity).toBe(0);
      }
    }
  });

  it("Warm Hug: the arms are shown wide open early, close slowly from the name's step, squeeze once and rest; the glow brightens", () => {
    for (const motion of ["full", "light"] as const) {
      const plan = planFor("hug", "COMMON", motion);
      const { armStart, armEnd, foreStart, foreEnd, squeeze, glow } = plan.tracks;
      // Open: each upper arm turned out from its shoulder, each forearm unfolded up and out (mirrored on the end side).
      expect(angles(armStart)[0]).toBe(HUG_ARMS.shoulderDeg);
      expect(angles(armEnd)[0]).toBe(-HUG_ARMS.shoulderDeg);
      expect(angles(foreStart)[0]).toBe(HUG_ARMS.elbowDeg);
      expect(angles(foreEnd)[0]).toBe(-HUG_ARMS.elbowDeg);
      for (const t of [armStart, armEnd, foreStart, foreEnd]) {
        // Visible (in the open pose) from about 80 ms, held open until the name's step, then one way to rest (no overshoot).
        const shownAt = t.keyframes.findIndex((k) => k.opacity === 1);
        expect(at(t, shownAt)).toBeLessThanOrEqual(100);
        const a = angles(t);
        expect(a[shownAt]).toBe(a[0]);
        expect(a[a.length - 1]).toBe(0);
        expect(keyframesOvershoot(a)).toBe(false);
        const moveFrom = at(t, t.keyframes.length - 2);
        expect(moveFrom).toBeGreaterThanOrEqual(plan.keyBeatMs - 2);
        // A gentle close: at least 600 ms (850+ with full motion).
        expect(end(t) - moveFrom).toBeGreaterThanOrEqual(motion === "full" ? 850 : 600);
        for (const k of t.keyframes.slice(1, -1)) expect(k.easing).toBe("cubic-bezier(0.45, 0, 0.55, 1)");
      }
      // Exactly one squeeze, after the arms have closed: in to scaleX(0.93) and back to exactly 1, eased, ~450 ms.
      expect(squeeze.delayMs).toBeGreaterThanOrEqual(Math.max(end(armStart), end(foreStart)));
      expect(scalesOf(squeeze)).toEqual([1, HUG_ARMS.squeezeScaleX, 1]);
      expect(squeeze.iterations).toBe(1);
      expect(squeeze.durationMs).toBe(HUG_ARMS.squeezeMs);
      expect(squeeze.keyframes.map((k) => k.transform)).toEqual(["scaleX(1)", `scaleX(${HUG_ARMS.squeezeScaleX})`, "scaleX(1)"]);
      // The glow only brightens (and only grows), ending fully bright after the squeeze.
      const g = glow.keyframes;
      expect(g[g.length - 1].opacity).toBe(1);
      for (let i = 1; i < g.length; i++) expect(g[i].opacity!).toBeGreaterThanOrEqual(g[i - 1].opacity!);
      expect(end(glow)).toBeGreaterThan(end(squeeze));
      expect(g[g.length - 2].opacity).toBeLessThan(1);
      expect(at(glow, g.length - 2)).toBeGreaterThanOrEqual(squeeze.delayMs);
    }
    expect(Math.max(...planFor("hug", "COMMON", "full").tracks.bloom.keyframes.map((k) => k.opacity ?? 0))).toBeLessThanOrEqual(0.75);
    expect(planFor("hug", "COMMON", "light").tracks.bloom).toBeUndefined();
    // Only the hug's own squeeze is allowed to return: the allow-list names this kind and track, nothing broader.
    expect(Object.keys(SCALE_RETURN_ALLOW).filter((k) => k.startsWith("hug/"))).toEqual(["hug/squeeze"]);
  });

  it("Little Sunflower: the petals open (grow and turn into place, back ring then front ring), then it sways once", () => {
    const plan = planFor("bloom", "COMMON", "full");
    const { petalsBack, petalsFront, sway } = plan.tracks;
    for (const t of [petalsBack, petalsFront]) {
      const scales = scalesOf(t);
      expect(scales[0]).toBeLessThanOrEqual(0.2);
      expect(scales[scales.length - 1]).toBe(1);
      expect(t.keyframes[t.keyframes.length - 1].transform).toBe("rotate(0deg) scale(1)");
    }
    expect(petalsFront.delayMs).toBeGreaterThan(petalsBack.delayMs);
    // The sway starts once the petals are open, goes one way then the other, and ends at rest.
    expect(sway.delayMs).toBeGreaterThanOrEqual(petalsFront.delayMs + petalsFront.durationMs);
    const a = angles(sway);
    expect(a[0]).toBe(0);
    expect(a[a.length - 1]).toBe(0);
    expect(a.filter((v) => v > 0)).toHaveLength(1);
    expect(a.filter((v) => v < 0)).toHaveLength(1);
  });

  it("Good Vibes: the art is opaque at once, then the sun rises slowly (about a second, a visible travel) while its rays keep turning", () => {
    for (const tier of GIFT_TIERS) {
      for (const motion of ["full", "light"] as const) {
        const plan = planFor("sun-rise", tier, motion);
        const label = `${tier}/${motion}`;
        const { art, rise, spin } = plan.tracks;
        expect(end(art), label).toBeLessThanOrEqual(150);
        // A long rise (900-1200 ms full, 800 light), a clearly visible travel, faded in within its first 100 ms (so the
        // fade never hides it), eased out to rest without overshoot.
        expect(rise.durationMs, label).toBe(SUN_RISE.ms[motion]);
        if (motion === "full") expect(rise.durationMs >= 900 && rise.durationMs <= 1200, label).toBe(true);
        const ys = rise.keyframes.map((k) => Number(k.transform!.match(/translateY\((-?[0-9.]+)px\)/)![1]));
        expect(ys[0], label).toBe(Math.round(190 * SUN_RISE.travel * 10) / 10);
        expect(ys[ys.length - 1], label).toBe(0);
        for (let i = 1; i < ys.length; i++) expect(ys[i], label).toBeLessThan(ys[i - 1]);
        expect(at(rise, rise.keyframes.findIndex((k) => k.opacity === 1)) - rise.delayMs, label).toBeLessThanOrEqual(100);
        // Narrow exception to "the main motion ends on the name's step": the key beat is still the name's step (the
        // sound's hit, checked for every plan above), and the sun passes through it mid-rise and is in place shortly
        // after, before the reveal's last line (arrivedMs <= the timeline's doneMs, also checked above).
        expect(rise.delayMs, label).toBeLessThanOrEqual(plan.keyBeatMs);
        expect(end(rise), label).toBeGreaterThan(plan.keyBeatMs);
        expect(plan.arrivedMs, label).toBe(end(rise));
        const a = angles(spin);
        expect(a[0], label).toBeLessThan(0);
        expect(a[a.length - 1], label).toBe(0);
        // Still turning after the sun has arrived.
        expect(end(spin), label).toBeGreaterThan(end(rise));
      }
    }
    expect(planFor("sun-rise", "COMMON", "full").tracks.spin.durationMs).toBeGreaterThanOrEqual(2000);
  });

  it("Thinking of You: the sealed flap folds into its hinge, the open flap unfolds, then the note slides up with a sparkle", () => {
    const plan = planFor("letter", "COMMON", "full");
    const { flapFront, flapBack, note } = plan.tracks;
    const endOf = (t: SignatureTrack) => t.delayMs + t.durationMs;
    // The sealed flap is shown on arrival and held still past the name's step (so the seal registers), then gone exactly
    // when the open flap starts.
    expect(flapFront.keyframes.some((k, i) => k.opacity === 1 && at(flapFront, i) <= plan.keyBeatMs)).toBe(true);
    const sealedUntil = at(flapFront, flapFront.keyframes.findIndex((k) => k.easing === "cubic-bezier(0.55, 0, 0.85, 0.4)"));
    expect(Math.abs(sealedUntil - plan.keyBeatMs - LETTER_SEALED_HOLD_MS)).toBeLessThanOrEqual(2);
    expect(LETTER_SEALED_HOLD_MS).toBeGreaterThanOrEqual(350);
    expect(flapFront.keyframes.filter((k, i) => at(flapFront, i) <= sealedUntil).every((k) => k.transform === "scaleY(1)")).toBe(true);
    expect(flapFront.keyframes[flapFront.keyframes.length - 1]).toMatchObject({ transform: "scaleY(0)", opacity: 0 });
    expect(flapBack.delayMs).toBe(endOf(flapFront));
    expect(flapBack.keyframes[flapBack.keyframes.length - 1]).toMatchObject({ transform: "scaleY(1)", opacity: 1 });
    expect(note.delayMs).toBeGreaterThan(flapBack.delayMs);
    expect(note.keyframes[note.keyframes.length - 1].transform).toBe("translateY(0px)");
    const sparkles = plan.particles.filter((p) => p.shape === "sparkle");
    expect(sparkles.length).toBeGreaterThanOrEqual(2);
    for (const s of sparkles) {
      expect(plan.tracks[s.id].delayMs).toBeGreaterThan(note.delayMs);
      expect(Math.max(...plan.tracks[s.id].keyframes.map((k) => k.opacity ?? 0))).toBeLessThanOrEqual(0.9);
    }
    expect(LETTER_HINGE.y).toBeGreaterThan(0.3);
    expect(planFor("letter", "COMMON", "light").particles).toEqual([]);
  });

  it("reduced motion: only the art's fade (its layers rest in their final pose: the open flower, the open envelope)", () => {
    for (const kind of FREE_KINDS) expect(Object.keys(planFor(kind, "COMMON", "still").tracks)).toEqual(["art"]);
  });
});
