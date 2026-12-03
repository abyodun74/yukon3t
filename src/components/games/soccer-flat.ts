// The flat Penalty Shootout view (Games hub Phase 7): a 2D canvas of the goal as seen from behind the penalty spot,
// used when WebGL isn't available, the 3D module can't load, or its context is lost (soccer-pitch.tsx). Same contract as
// the 3D view (soccer-renderer.ts): it draws the goal, the net, the keeper (number on the front), the striker (number on
// the back) and the ball, plays an already-resolved kick, and maps a pointer back to goal centimetres. Cosmetic only.

import { SOCCER_COLORS, SOCCER_FLIGHT_MS, SOCCER_HOLD_MS, SOCCER_RUNUP_MS } from "@/lib/games/soccer/palette";
import {
  BALL_RADIUS_CM,
  GOAL_HALF_WIDTH_CM,
  GOAL_HEIGHT_CM,
  KEEPER_ZONE_X_CM,
  KEEPER_ZONE_Y_CM,
  type Dive,
  type Kick,
  type KickResult,
} from "@/lib/games/soccer/resolver";
import { easeInOut, easeOut, type KitLook, type SoccerRenderer, type SoccerScene } from "@/components/games/soccer-renderer";

type Frame = { ballX: number; ballY: number; ballR: number; dive: Dive | null; diveT: number; runT: number };

export function createFlatRenderer(canvas: HTMLCanvasElement): SoccerRenderer {
  const g = canvas.getContext("2d");
  let scene: SoccerScene | null = null;
  let raf = 0;
  let playing: { kick: Kick; result: KickResult; start: number | null; done: () => void } | null = null;

  const size = () => {
    const w = canvas.clientWidth || 320;
    const h = canvas.clientHeight || 200;
    return { w, h, k: (w * 0.62) / (2 * GOAL_HALF_WIDTH_CM), gy: h * 0.7 };
  };

  const toScreen = (x: number, y: number) => {
    const { w, k, gy } = size();
    return { px: w / 2 + x * k, py: gy - y * k };
  };

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { w, h } = size();
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    g?.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const figure = (look: KitLook, cx: number, footY: number, height: number, angle: number, front: boolean) => {
    if (!g) return;
    g.save();
    g.translate(cx, footY - height / 2);
    g.rotate(angle);
    const u = height / 10;
    // Legs, shorts, shirt, arms, head.
    g.fillStyle = "#2b2b2b";
    g.fillRect(-1.4 * u, 1.5 * u, 1.1 * u, 3.5 * u);
    g.fillRect(0.3 * u, 1.5 * u, 1.1 * u, 3.5 * u);
    g.fillStyle = look.shorts;
    g.fillRect(-1.6 * u, 0.4 * u, 3.2 * u, 1.6 * u);
    g.fillStyle = look.shirt;
    g.fillRect(-1.8 * u, -2.8 * u, 3.6 * u, 3.4 * u);
    g.fillRect(-3.1 * u, -2.6 * u, 1.3 * u, 2.8 * u);
    g.fillRect(1.8 * u, -2.6 * u, 1.3 * u, 2.8 * u);
    g.fillStyle = look.trim;
    g.fillRect(-1.8 * u, -2.8 * u, 3.6 * u, 0.35 * u);
    g.fillStyle = look.numberInk;
    g.font = `700 ${Math.round(2 * u)}px system-ui, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(String(look.number), 0, (front ? -0.9 : -1.1) * u);
    g.fillStyle = "#c68a5a";
    g.beginPath();
    g.arc(0, -3.9 * u, 1.05 * u, 0, Math.PI * 2);
    g.fill();
    if (!front) {
      g.fillStyle = "#3a2a1e";
      g.beginPath();
      g.arc(0, -4.1 * u, 1.05 * u, Math.PI, 0);
      g.fill();
    }
    g.restore();
  };

  const draw = (frame: Frame) => {
    if (!g || !scene) return;
    const { w, h, k, gy } = size();
    g.clearRect(0, 0, w, h);
    // Sky and stands.
    g.fillStyle = SOCCER_COLORS.sky;
    g.fillRect(0, 0, w, h);
    g.fillStyle = SOCCER_COLORS.standHigh;
    g.fillRect(0, h * 0.08, w, h * 0.22);
    g.fillStyle = SOCCER_COLORS.standLow;
    g.fillRect(0, h * 0.3, w, h * 0.12);
    for (let i = 0; i < 220; i++) {
      // A fixed crowd pattern (no randomness needed for looks).
      const x = ((i * 97) % 211) / 211;
      const y = ((i * 53) % 101) / 101;
      g.fillStyle = SOCCER_COLORS.crowd[i % SOCCER_COLORS.crowd.length];
      g.fillRect(x * w, h * 0.1 + y * h * 0.3, Math.max(2, w / 160), Math.max(2, w / 160));
    }
    // Grass with mowing stripes.
    g.fillStyle = SOCCER_COLORS.grass;
    g.fillRect(0, h * 0.42, w, h * 0.58);
    g.fillStyle = SOCCER_COLORS.grassStripe;
    for (let i = 0; i < 6; i += 2) g.fillRect(0, h * 0.42 + (i * h * 0.58) / 6, w, (h * 0.58) / 6);
    // Goal line, six-yard box and penalty area (a simple perspective).
    g.strokeStyle = SOCCER_COLORS.line;
    g.lineWidth = Math.max(1.5, w / 400);
    g.beginPath();
    g.moveTo(0, gy);
    g.lineTo(w, gy);
    const box = (half: number, depthPx: number) => {
      g.moveTo(w / 2 - half * k, gy);
      g.lineTo(w / 2 - half * k * 1.35, gy + depthPx);
      g.lineTo(w / 2 + half * k * 1.35, gy + depthPx);
      g.lineTo(w / 2 + half * k, gy);
    };
    box(GOAL_HALF_WIDTH_CM + 550, h * 0.07);
    box(GOAL_HALF_WIDTH_CM + 1650, h * 0.2);
    g.stroke();
    // Penalty spot.
    g.fillStyle = SOCCER_COLORS.line;
    g.beginPath();
    g.ellipse(w / 2, h * 0.95, w / 90, w / 260, 0, 0, Math.PI * 2);
    g.fill();
    // Net.
    const left = toScreen(-GOAL_HALF_WIDTH_CM, 0);
    const top = toScreen(GOAL_HALF_WIDTH_CM, GOAL_HEIGHT_CM);
    g.strokeStyle = SOCCER_COLORS.net;
    g.globalAlpha = 0.35;
    g.lineWidth = 1;
    g.beginPath();
    for (let x = -GOAL_HALF_WIDTH_CM; x <= GOAL_HALF_WIDTH_CM; x += 30) {
      const p = toScreen(x, 0);
      g.moveTo(p.px, p.py);
      g.lineTo(p.px, top.py);
    }
    for (let y = 0; y <= GOAL_HEIGHT_CM; y += 30) {
      const p = toScreen(0, y);
      g.moveTo(left.px, p.py);
      g.lineTo(top.px, p.py);
    }
    g.stroke();
    g.globalAlpha = 1;
    // Highlights: the dive zone being chosen, the aim marker.
    if (scene.dive) {
      const zx = KEEPER_ZONE_X_CM[scene.dive.col];
      const zy = KEEPER_ZONE_Y_CM[scene.dive.row];
      const a = toScreen(zx - 120, zy + 60);
      g.fillStyle = SOCCER_COLORS.diveZone;
      g.globalAlpha = 0.35;
      g.fillRect(a.px, a.py, 240 * k, 120 * k);
      g.globalAlpha = 1;
      g.strokeStyle = SOCCER_COLORS.diveZone;
      g.lineWidth = 2;
      g.strokeRect(a.px, a.py, 240 * k, 120 * k);
    }
    // Keeper.
    const keeperX = frame.dive ? KEEPER_ZONE_X_CM[frame.dive.col] * frame.diveT : 0;
    const lift = frame.dive ? (frame.dive.row === 1 ? 60 : 0) * frame.diveT : 0;
    const angle = frame.dive && frame.dive.col !== 1 ? (frame.dive.col === 0 ? -1 : 1) * 1.2 * frame.diveT : 0;
    const kp = toScreen(keeperX, lift);
    figure(scene.keeper, kp.px, kp.py, 185 * k, angle, true);
    // Posts and crossbar over the keeper.
    g.strokeStyle = SOCCER_COLORS.post;
    g.lineWidth = Math.max(3, 12 * k);
    g.beginPath();
    g.moveTo(left.px, left.py);
    g.lineTo(left.px, top.py);
    g.lineTo(top.px, top.py);
    g.lineTo(top.px, left.py);
    g.stroke();
    if (scene.aim) {
      const a = toScreen(scene.aim.x, scene.aim.y);
      g.strokeStyle = SOCCER_COLORS.aim;
      g.lineWidth = 3;
      g.beginPath();
      g.arc(a.px, a.py, Math.max(8, 26 * k), 0, Math.PI * 2);
      g.moveTo(a.px - 40 * k, a.py);
      g.lineTo(a.px + 40 * k, a.py);
      g.moveTo(a.px, a.py - 40 * k);
      g.lineTo(a.px, a.py + 40 * k);
      g.stroke();
    }
    // Striker (from behind) and ball.
    figure(scene.kicker, w * (0.33 + 0.08 * frame.runT), h * 1.02, h * 0.42, 0, false);
    g.fillStyle = SOCCER_COLORS.ball;
    g.strokeStyle = SOCCER_COLORS.ballPatch;
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(frame.ballX, frame.ballY, frame.ballR, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = SOCCER_COLORS.ballPatch;
    g.beginPath();
    g.arc(frame.ballX, frame.ballY, frame.ballR * 0.35, 0, Math.PI * 2);
    g.fill();
  };

  const restFrame = (): Frame => {
    const { w, h, k } = size();
    const result = scene?.result ?? null;
    if (!result) return { ballX: w / 2, ballY: h * 0.93, ballR: w / 45, dive: null, diveT: 0, runT: 0 };
    const end = toScreen(result.x, result.y);
    return { ballX: end.px, ballY: end.py, ballR: Math.max(3, BALL_RADIUS_CM * k), dive: result.dive, diveT: 1, runT: 1 };
  };

  const tick = (now: number) => {
    if (!playing) return;
    if (playing.start === null) playing.start = now;
    const t = now - playing.start;
    const { w, h, k } = size();
    const end = toScreen(playing.result.x, playing.result.y);
    const startX = w / 2;
    const startY = h * 0.93;
    const f = Math.min(1, Math.max(0, (t - SOCCER_RUNUP_MS) / SOCCER_FLIGHT_MS));
    const e = easeOut(f);
    // The curl bends the path sideways in the middle of the flight.
    const bend = Math.sin(Math.PI * f) * playing.kick.curl * 18 * k * -1;
    const frame: Frame = {
      ballX: startX + (end.px - startX) * e + bend,
      ballY: startY + (end.py - startY) * e - Math.sin(Math.PI * f) * h * 0.05,
      ballR: w / 45 + (Math.max(3, BALL_RADIUS_CM * k) - w / 45) * e,
      dive: playing.result.dive,
      diveT: easeInOut((t - SOCCER_RUNUP_MS - SOCCER_FLIGHT_MS * 0.15) / (SOCCER_FLIGHT_MS * 0.8)),
      runT: easeOut(t / SOCCER_RUNUP_MS),
    };
    draw(frame);
    if (t >= SOCCER_RUNUP_MS + SOCCER_FLIGHT_MS + SOCCER_HOLD_MS) {
      const done = playing.done;
      playing = null;
      draw(restFrame());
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
      if (!playing) draw(restFrame());
    },
    play(kick, result, onDone) {
      cancelAnimationFrame(raf);
      if (scene) scene = { ...scene, aim: null, dive: null, result };
      playing = { kick, result, start: null, done: onDone };
      raf = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(raf);
      playing = null;
      draw(restFrame());
    },
    toGoal(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      const { w, k, gy } = size();
      const px = ((clientX - rect.left) / rect.width) * w;
      const py = ((clientY - rect.top) / rect.height) * size().h;
      const x = (px - w / 2) / k;
      const y = (gy - py) / k;
      if (Math.abs(x) > GOAL_HALF_WIDTH_CM + 150 || y < -60 || y > GOAL_HEIGHT_CM + 120) return null;
      return { x, y };
    },
    resize() {
      resize();
      if (!playing) draw(restFrame());
    },
    dispose() {
      cancelAnimationFrame(raf);
      playing = null;
    },
  };
}
