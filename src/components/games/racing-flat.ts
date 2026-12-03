// Ghost Racing's view from above (Games hub Phase 8): the 2D canvas the stage uses when WebGL isn't available, the 3D
// code can't load or its WebGL context is lost. It draws the very same simulation (racing/sim.ts) as racing-three.ts, so a
// race plays exactly the same; only the picture changes. The view follows the car and turns with it (the car always
// points up the screen), so steering left and right looks the same as in the chase view. Layers are strokes along the
// centre line: barrier, run-off grass, red and white kerbs, the road with its centre dashes, the chequered finish line.
// Cars are rounded boxes with their number (never colour alone); the ghost is drawn see-through. Rendering only.

import { RACING_COLORS, GHOST_OPACITY, type CarLook } from "@/lib/games/racing/palette";
import { centreLine, pointNormals, widthsOf, type CarPose, type RaceFrame, type RacingRenderer, type RendererSetup } from "@/components/games/racing-renderer";

/** A rounded box (plain box where the canvas has no roundRect, older WebKit). */
function roundBox(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  if (typeof g.roundRect === "function") g.roundRect(x, y, w, h, r);
  else g.rect(x, y, w, h);
}

/** Pixels per metre at a 360px-wide stage (scaled with the stage's width). */
const BASE_SCALE = 5.2;

export function createFlatRenderer(canvas: HTMLCanvasElement, setup: RendererSetup): RacingRenderer {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  const g: CanvasRenderingContext2D = ctx;
  const pts = centreLine(setup.track);
  const normals = pointNormals(setup.track);
  const w = widthsOf(setup.track);
  let width = 0;
  let height = 0;
  let ratio = 1;

  const resize = () => {
    ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth || 360;
    height = canvas.clientHeight || 225;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  };
  resize();

  const path = () => {
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
    g.closePath();
  };

  const drawCar = (pose: CarPose, look: CarLook, alpha: number) => {
    g.save();
    g.globalAlpha = alpha;
    g.translate(pose.x, pose.y);
    g.rotate(pose.heading);
    // The car points along +x in its own frame: 4.4 m long, 2 m wide.
    g.fillStyle = "rgba(0,0,0,0.25)";
    g.fillRect(-2.1, -0.85, 4.4, 2);
    g.fillStyle = look.body;
    roundBox(g, -2.2, -1, 4.4, 2, 0.5);
    g.fill();
    g.fillStyle = look.stripe;
    g.fillRect(-2.2, -0.18, 4.4, 0.36);
    g.fillStyle = "rgba(20,30,45,0.85)";
    g.fillRect(0.4, -0.8, 0.9, 1.6);
    g.rotate(Math.PI / 2);
    g.fillStyle = look.numberInk;
    g.font = "800 1.3px system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(String(look.number), 0, 0.8);
    g.restore();
  };

  const draw = (frame: RaceFrame) => {
    const scale = (BASE_SCALE * width) / 360;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.fillStyle = RACING_COLORS.grassDark;
    g.fillRect(0, 0, width, height);
    // Camera: the car a little below the middle, pointing up.
    g.translate(width / 2, height * 0.68);
    g.scale(scale, scale);
    g.rotate(-frame.player.heading - Math.PI / 2);
    g.translate(-frame.player.x, -frame.player.y);
    g.lineJoin = "round";
    g.lineCap = "round";
    path();
    g.strokeStyle = RACING_COLORS.barrier;
    g.lineWidth = 2 * w.barrier + 1.2;
    g.stroke();
    g.strokeStyle = RACING_COLORS.grass;
    g.lineWidth = 2 * w.barrier;
    g.stroke();
    g.strokeStyle = RACING_COLORS.kerbRed;
    g.lineWidth = 2 * w.kerb;
    g.stroke();
    g.setLineDash([3, 3]);
    g.strokeStyle = RACING_COLORS.kerbWhite;
    g.stroke();
    g.setLineDash([]);
    g.strokeStyle = RACING_COLORS.road;
    g.lineWidth = 2 * w.road;
    g.stroke();
    g.setLineDash([4, 6]);
    g.strokeStyle = RACING_COLORS.roadLine;
    g.lineWidth = 0.25;
    g.stroke();
    g.setLineDash([]);
    // Finish line: a chequered strip across the road at point 0.
    const p0 = pts[0];
    const n0 = normals[0];
    const along = { x: -n0.y, y: n0.x };
    const cells = 8;
    const cell = (2 * w.road) / cells;
    for (let c = 0; c < cells; c++) {
      for (let r = 0; r < 2; r++) {
        g.fillStyle = (c + r) % 2 === 0 ? RACING_COLORS.finish : RACING_COLORS.checker;
        const ox = p0.x + n0.x * (-w.road + c * cell) + along.x * (r - 1) * cell;
        const oy = p0.y + n0.y * (-w.road + c * cell) + along.y * (r - 1) * cell;
        g.beginPath();
        g.moveTo(ox, oy);
        g.lineTo(ox + n0.x * cell, oy + n0.y * cell);
        g.lineTo(ox + n0.x * cell + along.x * cell, oy + n0.y * cell + along.y * cell);
        g.lineTo(ox + along.x * cell, oy + along.y * cell);
        g.closePath();
        g.fill();
      }
    }
    if (frame.ghost && setup.ghost) drawCar(frame.ghost, setup.ghost, GHOST_OPACITY);
    drawCar(frame.player, setup.car, 1);
  };

  return {
    kind: "2d",
    draw,
    resize,
    dispose() {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
    },
  };
}

/** The minimap: the whole track fitted into a small canvas, with the car and the ghost as dots. */
export function drawMinimap(canvas: HTMLCanvasElement, line: { x: number; y: number }[], player: CarPose, ghost: CarPose | null, carColor: string) {
  const g = canvas.getContext("2d");
  if (!g) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const size = canvas.clientWidth || 88;
  if (canvas.width !== Math.round(size * ratio)) {
    canvas.width = Math.round(size * ratio);
    canvas.height = Math.round(size * ratio);
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of line) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const pad = 8;
  const s = (size - 2 * pad) / Math.max(maxX - minX, maxY - minY);
  const ox = pad + ((size - 2 * pad) - (maxX - minX) * s) / 2;
  const oy = pad + ((size - 2 * pad) - (maxY - minY) * s) / 2;
  const tx = (x: number) => ox + (x - minX) * s;
  const ty = (y: number) => oy + (y - minY) * s;
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, size, size);
  g.fillStyle = "rgba(11,18,32,0.55)";
  roundBox(g, 0, 0, size, size, 10);
  g.fill();
  g.beginPath();
  g.moveTo(tx(line[0].x), ty(line[0].y));
  for (const p of line) g.lineTo(tx(p.x), ty(p.y));
  g.closePath();
  g.strokeStyle = RACING_COLORS.minimapTrack;
  g.lineWidth = 2.5;
  g.lineJoin = "round";
  g.stroke();
  if (ghost) {
    g.fillStyle = RACING_COLORS.minimapGhost;
    g.globalAlpha = 0.85;
    g.beginPath();
    g.arc(tx(ghost.x), ty(ghost.y), 3.2, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 1;
  }
  g.fillStyle = carColor;
  g.strokeStyle = "#ffffff";
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(tx(player.x), ty(player.y), 4, 0, Math.PI * 2);
  g.fill();
  g.stroke();
}
