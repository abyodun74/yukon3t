// The flat Bowling view (Games hub Phase 10): a 2D canvas of the lane seen from above, laid across the stage (the foul
// line on the left, the pins on the right, the bowler's right towards the bottom), used when WebGL isn't available, the
// 3D module can't load, or its context is lost (bowling-lane.tsx). Same contract as the 3D view (bowling-renderer.ts):
// it draws the lane, its arrows, the pins standing, the ball and the aim guide, plays a throw from its recorded frames
// and maps a pointer back to the lane. The long approach is drawn shortened and the pin deck at full scale, so the pins
// stay big enough to read on a phone. Cosmetic only.

import { BOWLING_COLORS } from "@/lib/games/bowling/palette";
import { BALL_R, DOWN_PIN_R, GUTTER_W, LANE_HALF, LANE_LENGTH, PIN_R, PIN_SPOTS, PIT_Y, type BowlingFrame, type RollResult } from "@/lib/games/bowling/physics";
import { unitVector } from "@/lib/games/cue/det-math";
import { planTiming, simTimeAt, type PlaybackTiming } from "@/components/games/bowling-timing";
import { AIM_GUIDE_MM, PIN_FALL_MS, type BowlingRenderer, type BowlingScene } from "@/components/games/bowling-renderer";

const DECK_FROM = LANE_LENGTH - 900;
const VIEW_END = PIT_Y + 150;
const HALF_SPAN = LANE_HALF + GUTTER_W + 120;

export function createFlatRenderer(canvas: HTMLCanvasElement): BowlingRenderer {
  const g = canvas.getContext("2d");
  let scene: BowlingScene | null = null;
  let raf = 0;
  let playing: { frames: BowlingFrame[]; falls: RollResult["falls"]; timing: PlaybackTiming; start: number | null; done: () => void; onStart?: () => void; reduced: boolean } | null = null;

  const size = () => {
    const w = canvas.clientWidth || 320;
    const h = canvas.clientHeight || 200;
    // Isotropic scale for the deck, fitted to the height; the approach takes what is left of the width.
    const k = Math.min(h / (2 * HALF_SPAN), (w * 0.6) / (VIEW_END - DECK_FROM));
    const deckLeft = w - (VIEW_END - DECK_FROM) * k;
    return { w, h, k, deckLeft };
  };

  /** Lane (x across, y down the lane) to screen. */
  const toScreen = (x: number, y: number) => {
    const { h, k, deckLeft } = size();
    const px = y >= DECK_FROM ? deckLeft + (y - DECK_FROM) * k : (y / DECK_FROM) * deckLeft;
    return { px, py: h / 2 + x * k };
  };

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { w, h } = size();
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    g?.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const drawLane = () => {
    if (!g) return;
    const { w, h, k } = size();
    g.fillStyle = BOWLING_COLORS.sky;
    g.fillRect(0, 0, w, h);
    const top = toScreen(-(LANE_HALF + GUTTER_W), 0).py;
    const bottom = toScreen(LANE_HALF + GUTTER_W, 0).py;
    const laneTop = toScreen(-LANE_HALF, 0).py;
    const laneBottom = toScreen(LANE_HALF, 0).py;
    const pit = toScreen(0, PIT_Y).px;
    g.fillStyle = BOWLING_COLORS.gutter;
    g.fillRect(0, top, pit, bottom - top);
    g.fillStyle = BOWLING_COLORS.lane;
    g.fillRect(0, laneTop, pit, laneBottom - laneTop);
    g.strokeStyle = BOWLING_COLORS.laneBoard;
    g.lineWidth = 1;
    for (let b = -LANE_HALF + 27; b < LANE_HALF; b += 108) {
      const y = toScreen(b, 0).py;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(pit, y);
      g.stroke();
    }
    // The arrows (15 feet) and the foul line.
    g.fillStyle = BOWLING_COLORS.arrow;
    for (let i = -3; i <= 3; i++) {
      const p = toScreen(i * 135, 4572 + Math.abs(i) * 300);
      g.beginPath();
      g.moveTo(p.px + 6, p.py);
      g.lineTo(p.px - 4, p.py - 4);
      g.lineTo(p.px - 4, p.py + 4);
      g.closePath();
      g.fill();
    }
    g.fillStyle = BOWLING_COLORS.pit;
    g.fillRect(pit, top - 10, w - pit, bottom - top + 20);
    g.fillStyle = BOWLING_COLORS.kickback;
    const kb = toScreen(0, LANE_LENGTH - 300).px;
    g.fillRect(kb, top - 8, pit - kb, 8);
    g.fillRect(kb, bottom, pit - kb, 8);
    void k;
  };

  const drawPin = (x: number, y: number, state: 0 | 1, fallT: number, dir: { dx: number; dy: number } | null) => {
    if (!g) return;
    const { k } = size();
    const p = toScreen(x, y);
    if (state === 0 || !dir) {
      g.fillStyle = BOWLING_COLORS.pin;
      g.beginPath();
      g.arc(p.px, p.py, Math.max(3, PIN_R * k), 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = BOWLING_COLORS.pinBand;
      g.lineWidth = Math.max(1.5, PIN_R * k * 0.35);
      g.beginPath();
      g.arc(p.px, p.py, Math.max(1.5, PIN_R * k * 0.45), 0, Math.PI * 2);
      g.stroke();
      return;
    }
    // A falling or lying pin: a capsule that grows along the way it fell.
    const len = DOWN_PIN_R * 2 * k * Math.min(1, fallT);
    const ex = p.px + dir.dy * len;
    const ey = p.py + dir.dx * len;
    g.strokeStyle = BOWLING_COLORS.pin;
    g.lineCap = "round";
    g.lineWidth = Math.max(3, PIN_R * k * 1.4);
    g.beginPath();
    g.moveTo(p.px, p.py);
    g.lineTo(ex, ey);
    g.stroke();
    g.strokeStyle = BOWLING_COLORS.pinBand;
    g.lineWidth = Math.max(1.5, PIN_R * k * 0.5);
    g.beginPath();
    g.moveTo(p.px + (ex - p.px) * 0.6, p.py + (ey - p.py) * 0.6);
    g.lineTo(p.px + (ex - p.px) * 0.7, p.py + (ey - p.py) * 0.7);
    g.stroke();
  };

  const drawBall = (x: number, y: number, color: string, alpha = 1, scale = 1) => {
    if (!g) return;
    const { k } = size();
    const p = toScreen(x, y);
    const r = Math.max(6, BALL_R * k * 1.3) * scale;
    g.globalAlpha = alpha;
    g.fillStyle = color;
    g.beginPath();
    g.arc(p.px, p.py, r, 0, Math.PI * 2);
    g.fill();
    if (alpha === 1) {
      // A pale ring and a highlight keep the ball readable on the lane and the pins.
      g.strokeStyle = "rgba(255,255,255,0.85)";
      g.lineWidth = 1.5;
      g.stroke();
      g.fillStyle = "rgba(255,255,255,0.45)";
      g.beginPath();
      g.arc(p.px - r * 0.3, p.py - r * 0.3, r * 0.25, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
  };

  const drawGuide = (aim: BowlingScene["aim"]) => {
    if (!g || !aim) return;
    const dir = unitVector(9000 - aim.a);
    g.strokeStyle = BOWLING_COLORS.guide;
    g.lineWidth = 2;
    g.setLineDash([4, 5]);
    g.beginPath();
    for (let s = 0; s <= 20; s++) {
      const d = (AIM_GUIDE_MM * s) / 20;
      const p = toScreen(aim.x + dir.x * d, dir.y * d);
      if (s === 0) g.moveTo(p.px, p.py);
      else g.lineTo(p.px, p.py);
    }
    g.stroke();
    g.setLineDash([]);
  };

  const showStatic = () => {
    if (!g || !scene) return;
    drawLane();
    for (let i = 0; i < 10; i++) if (scene.standing & (1 << i)) drawPin(PIN_SPOTS[i].x, PIN_SPOTS[i].y, 0, 0, null);
    if (scene.aim) {
      drawGuide(scene.aim);
      drawBall(scene.aim.x, 0, scene.ballColor);
    }
  };

  const tick = (now: number) => {
    if (!playing || !scene || !g) return;
    let starting = false;
    if (playing.start === null) {
      playing.start = now;
      starting = true;
    }
    const elapsed = now - playing.start;
    const simMs = simTimeAt(playing.timing, elapsed);
    const { frames, falls } = playing;
    // Between two recorded frames the ball is interpolated, so it glides instead of stepping.
    const at = Math.min(frames.length - 1, simMs / 10);
    const index = Math.floor(at);
    const f = frames[index];
    const next = frames[Math.min(frames.length - 1, index + 1)];
    const u = at - index;
    const bx = f.bx + (next.bx - f.bx) * u;
    const by = f.by + (next.by - f.by) * u;
    drawLane();
    f.pins.forEach((pin, i) => {
      if (pin.s === 2) return;
      const fall = falls.find((x) => x.pin === i);
      const t = fall ? (simMs - fall.step) / PIN_FALL_MS : 0;
      drawPin(pin.x, pin.y, pin.s === 1 ? 1 : 0, t, fall ? { dx: fall.dx, dy: fall.dy } : null);
    });
    // A short fading trail behind the ball (not under reduced motion) shows where it has been (it can't be missed on a small screen).
    for (let n = playing.reduced ? 0 : 6; n >= 1; n--) {
      const tf = frames[Math.max(0, index - n * 4)];
      if (tf.by < VIEW_END && tf.by < by) drawBall(tf.bx, tf.by, scene.ballColor, 0.1 + 0.05 * (6 - n), 0.55 + 0.07 * (6 - n));
    }
    if (by < VIEW_END) drawBall(bx, by, scene.ballColor);
    if (starting) playing.onStart?.();
    if (elapsed >= playing.timing.totalRealMs) {
      const done = playing.done;
      playing = null;
      done();
      return;
    }
    raf = requestAnimationFrame(tick);
  };

  resize();
  return {
    kind: "2d",
    setScene(next) {
      scene = next;
      if (!playing) showStatic();
    },
    play(frames, falls, onDone, onStart, reducedMotion = false) {
      cancelAnimationFrame(raf);
      if (frames.length === 0) {
        onDone();
        return;
      }
      playing = { frames, falls, timing: planTiming(frames), start: null, done: onDone, onStart, reduced: reducedMotion };
      raf = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(raf);
      playing = null;
      showStatic();
    },
    toLane(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const { h, k, deckLeft } = size();
      const x = (sy - h / 2) / k;
      const y = sx >= deckLeft ? DECK_FROM + (sx - deckLeft) / k : (sx / deckLeft) * DECK_FROM;
      if (Math.abs(x) > HALF_SPAN || y < 0 || y > VIEW_END) return null;
      return { x, y };
    },
    resize() {
      resize();
      if (!playing) showStatic();
    },
    dispose() {
      cancelAnimationFrame(raf);
      playing = null;
    },
  };
}
