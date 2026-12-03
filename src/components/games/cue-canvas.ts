// The 2D top-down cue table (Pool and Snooker, Games hub Phase 5): drawn on a plain <canvas>, used when this device
// has no usable WebGL or the 3D code can't load (cue-table.tsx decides), so the game is always playable. Same scene and
// pointer mapping as the 3D renderer (cue-renderer.ts). Playback uses requestAnimationFrame timestamps for drawing only;
// the result of a shot never depends on it (the physics already finished before playback starts).

import { ballLook, CUE_COLORS, CUE_PLAYBACK_SPEED } from "@/lib/games/cue/palette";
import { unitVector } from "@/lib/games/cue/det-math";
import type { ShotFrames } from "@/lib/games/cue/physics";
import { tableFor, POOL_HEAD_STRING_X, SNOOKER_BAULK_X, SNOOKER_D_RADIUS, type Point } from "@/lib/games/cue/table";
import { framePos, type CueRenderer, type CueScene } from "@/components/games/cue-renderer";

export function createCanvasRenderer(canvas: HTMLCanvasElement): CueRenderer {
  const ctx = canvas.getContext("2d");
  let scene: CueScene | null = null;
  let raf = 0;
  let playing: { frames: ShotFrames; ids: readonly number[]; start: number | null; done: () => void } | null = null;
  let layout = { scale: 1, ox: 0, oy: 0, rail: 0 };

  const pixelSize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    return { w: Math.round((canvas.clientWidth || 320) * dpr), h: Math.round((canvas.clientHeight || 180) * dpr) };
  };
  // The canvas may be measured while still hidden (0 x 0 on screen): re-measure whenever its on-screen size changed, or
  // the drawing is a blurry 320 x 180 stretched over the table (seen in the render check).
  let measuredFor = "";
  const measure = () => {
    if (!scene) return;
    const spec = tableFor(scene.game);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth || 320;
    const h = canvas.clientHeight || 180;
    measuredFor = `${scene.game}:${w}x${h}@${dpr}`;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const rail = spec.width * 0.045;
    const scale = Math.min(canvas.width / (spec.width + 2 * rail), canvas.height / (spec.height + 2 * rail));
    layout = {
      scale,
      rail,
      ox: (canvas.width - (spec.width + 2 * rail) * scale) / 2 + rail * scale,
      oy: (canvas.height - (spec.height + 2 * rail) * scale) / 2 + rail * scale,
    };
  };

  const X = (x: number) => layout.ox + x * layout.scale;
  const Y = (y: number) => layout.oy + y * layout.scale;

  function drawBall(game: CueScene["game"], id: number, x: number, y: number, r: number, ghost = false) {
    if (!ctx) return;
    const look = ballLook(game, id);
    ctx.save();
    ctx.globalAlpha = ghost ? 0.45 : 1;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = look.stripe ? "#ffffff" : look.body;
    ctx.fill();
    if (look.stripe) {
      ctx.save();
      ctx.clip();
      ctx.fillStyle = look.body;
      ctx.fillRect(x - r, y - r * 0.55, r * 2, r * 1.1);
      ctx.restore();
    }
    if (look.label) {
      ctx.beginPath();
      ctx.arc(x, y, r * 0.5, 0, Math.PI * 2);
      ctx.fillStyle = CUE_COLORS.labelDisc;
      ctx.fill();
      ctx.fillStyle = CUE_COLORS.labelInk;
      ctx.font = `700 ${Math.max(7, r * 0.72)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(look.label, x, y + r * 0.04);
    }
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1, r * 0.1);
    ctx.strokeStyle = look.rim;
    ctx.stroke();
    ctx.restore();
  }

  function draw(positions: ((k: number) => [number, number] | null) | null) {
    if (!ctx || !scene) return;
    const spec = tableFor(scene.game);
    const colors = CUE_COLORS[scene.game];
    const s = layout.scale;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Rails, cloth.
    ctx.fillStyle = colors.rail;
    ctx.fillRect(X(-layout.rail), Y(-layout.rail), (spec.width + 2 * layout.rail) * s, (spec.height + 2 * layout.rail) * s);
    ctx.strokeStyle = colors.railLight;
    ctx.lineWidth = Math.max(1, layout.rail * s * 0.12);
    ctx.strokeRect(X(-layout.rail * 0.5), Y(-layout.rail * 0.5), (spec.width + layout.rail) * s, (spec.height + layout.rail) * s);
    ctx.fillStyle = colors.cloth;
    ctx.fillRect(X(0), Y(0), spec.width * s, spec.height * s);
    // Markings.
    ctx.strokeStyle = colors.line;
    ctx.lineWidth = Math.max(1, 1.5 * (window.devicePixelRatio || 1));
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    if (scene.game === "pool") {
      ctx.moveTo(X(POOL_HEAD_STRING_X), Y(0));
      ctx.lineTo(X(POOL_HEAD_STRING_X), Y(spec.height));
    } else {
      ctx.moveTo(X(SNOOKER_BAULK_X), Y(0));
      ctx.lineTo(X(SNOOKER_BAULK_X), Y(spec.height));
      ctx.moveTo(X(SNOOKER_BAULK_X), Y(spec.height / 2 - SNOOKER_D_RADIUS));
      ctx.arc(X(SNOOKER_BAULK_X), Y(spec.height / 2), SNOOKER_D_RADIUS * s, -Math.PI / 2, -Math.PI * 1.5, true);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    // Pockets.
    ctx.fillStyle = colors.pocket;
    for (const p of spec.pockets) {
      ctx.beginPath();
      ctx.arc(X(p.x), Y(p.y), spec.ballRadius * (p.kind === "corner" ? 2.1 : 1.9) * s, 0, Math.PI * 2);
      ctx.fill();
    }
    const r = spec.ballRadius * s;
    // Aim line and ghost ball.
    if (!positions && scene.aim) {
      const { from, guide, angle } = scene.aim;
      ctx.save();
      ctx.strokeStyle = CUE_COLORS.aim;
      ctx.lineWidth = Math.max(1.5, r * 0.12);
      ctx.setLineDash([r * 0.5, r * 0.4]);
      ctx.beginPath();
      ctx.moveTo(X(from.x), Y(from.y));
      ctx.lineTo(X(guide.ghost.x), Y(guide.ghost.y));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(X(guide.ghost.x), Y(guide.ghost.y), r, 0, Math.PI * 2);
      ctx.stroke();
      if (guide.objectDir) {
        ctx.beginPath();
        const ox = guide.ghost.x + guide.objectDir.x * 2 * spec.ballRadius;
        const oy = guide.ghost.y + guide.objectDir.y * 2 * spec.ballRadius;
        ctx.moveTo(X(ox), Y(oy));
        ctx.lineTo(X(ox + guide.objectDir.x * spec.ballRadius * 6), Y(oy + guide.objectDir.y * spec.ballRadius * 6));
        ctx.stroke();
      }
      // The cue, behind the ball.
      const d = unitVector(angle);
      ctx.strokeStyle = "#d9b27a";
      ctx.lineWidth = Math.max(2, r * 0.35);
      ctx.beginPath();
      ctx.moveTo(X(from.x - d.x * spec.ballRadius * 1.6), Y(from.y - d.y * spec.ballRadius * 1.6));
      ctx.lineTo(X(from.x - d.x * spec.ballRadius * 14), Y(from.y - d.y * spec.ballRadius * 14));
      ctx.stroke();
      ctx.restore();
    }
    // Balls.
    scene.balls.forEach((b, k) => {
      if (b.id === 0 && scene!.hideCue && !positions) return;
      const pos = positions ? positions(k) : b.on ? ([b.x, b.y] as [number, number]) : null;
      if (!pos) return;
      drawBall(scene!.game, b.id, X(pos[0]), Y(pos[1]), r);
    });
    if (!positions && scene.place) {
      const { x, y, valid } = scene.place;
      drawBall(scene.game, 0, X(x), Y(y), r, !valid);
      if (!valid) {
        // Not allowed here: a cross over the ball (never colour alone).
        ctx.strokeStyle = CUE_COLORS.aimInvalid;
        ctx.lineWidth = Math.max(2, r * 0.25);
        ctx.beginPath();
        ctx.moveTo(X(x) - r, Y(y) - r);
        ctx.lineTo(X(x) + r, Y(y) + r);
        ctx.moveTo(X(x) + r, Y(y) - r);
        ctx.lineTo(X(x) - r, Y(y) + r);
        ctx.stroke();
      }
    }
  }

  const tick = (now: number) => {
    if (!playing) return;
    if (playing.start === null) playing.start = now;
    const { frames } = playing;
    const framesPerMs = (frames.hz / frames.every / 1000) * CUE_PLAYBACK_SPEED;
    const f = (now - playing.start) * framesPerMs;
    if (f >= frames.count - 1) {
      const done = playing.done;
      playing = null;
      draw(null);
      done();
      return;
    }
    const i = Math.floor(f);
    const t = f - i;
    draw((k) => {
      const a = framePos(frames, i, k);
      const b = framePos(frames, i + 1, k);
      if (!a) return null;
      if (!b) return t < 0.5 ? a : null;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    });
    raf = requestAnimationFrame(tick);
  };

  return {
    kind: "2d",
    setScene(next) {
      scene = next;
      const size = pixelSize();
      if (measuredFor === "" || canvas.width !== size.w || canvas.height !== size.h || !measuredFor.startsWith(`${next.game}:`)) measure();
      if (!playing) draw(null);
    },
    setView() {
      // Always from above.
    },
    play(frames, ids, onDone) {
      cancelAnimationFrame(raf);
      playing = { frames, ids, start: null, done: onDone };
      raf = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(raf);
      playing = null;
      draw(null);
    },
    toTable(clientX, clientY): Point | null {
      if (!scene) return null;
      const spec = tableFor(scene.game);
      const rect = canvas.getBoundingClientRect();
      const px = ((clientX - rect.left) / rect.width) * canvas.width;
      const py = ((clientY - rect.top) / rect.height) * canvas.height;
      const x = (px - layout.ox) / layout.scale;
      const y = (py - layout.oy) / layout.scale;
      if (x < -layout.rail || y < -layout.rail || x > spec.width + layout.rail || y > spec.height + layout.rail) return null;
      return { x, y };
    },
    resize() {
      measure();
      if (!playing) draw(null);
    },
    dispose() {
      cancelAnimationFrame(raf);
      playing = null;
    },
  };
}
