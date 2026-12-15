// The 3D Bowling lane (Games hub Phase 10), drawn with three.js. Like the cue table, the pitch and the race track, this
// is the ONLY Bowling file that imports three, and bowling-lane.tsx loads it with a dynamic import() only on the Games
// page, after a WebGL probe, so three never lands in any other route's bundle (bowling-guards.test.ts and
// gift-3d-assets.test.ts check the imports). Everything is original and procedural: maple boards, arrows, pins (a lathe
// profile with a red neck band), ball, gutters, kickbacks and the curtain above the pins are made here (no images, no
// models, no brand or alley look). Rendering only: a throw is fully simulated before playback (physics.ts), so nothing
// here can change a result.
// - Main view from behind the foul line, plus an inset close-up of the pin deck (scissored viewport) so the pins read on
//   a phone; during a throw the main camera follows the ball down the lane, then holds near the pins.
// - Rendering is on demand (a scene change), plus a requestAnimationFrame loop only while a throw plays back.
// - Low-end phones: pixel ratio 1 and no shadows on weak devices, and if playback frames come slower than ~30 fps the
//   pixel ratio drops to 1 and shadows go off for the rest of the session (from requestAnimationFrame timestamps, which
//   only ever choose rendering quality).
// - A lost WebGL context calls onFail, and the stage switches to the flat canvas.

import * as THREE from "three";
import { BOWLING_COLORS } from "@/lib/games/bowling/palette";
import { BALL_R, GUTTER_W, KICKBACK_FROM_Y, LANE_HALF, LANE_LENGTH, PIN_SPOTS, PIT_Y, type BowlingFrame, type RollResult } from "@/lib/games/bowling/physics";
import { unitVector } from "@/lib/games/cue/det-math";
import { CAMERA_FOV, followCamera, staticCamera } from "@/components/games/bowling-framing";
import { planTiming, simTimeAt, type PlaybackTiming } from "@/components/games/bowling-timing";
import { AIM_GUIDE_MM, PIN_FALL_MS, easeOut, type BowlingRenderer, type BowlingScene } from "@/components/games/bowling-renderer";

let degraded = false;

function weakDevice(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 3;
}

const M = 1 / 1000;
const LANE_W = 2 * LANE_HALF * M;
const PIT_Z = -PIT_Y * M;
const BALL = BALL_R * M;

function canvasTexture(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  paint(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The pin's outline (radius, height in metres), turned on a lathe. */
const PIN_PROFILE: [number, number][] = [
  [0.0001, 0],
  [0.026, 0],
  [0.042, 0.02],
  [0.056, 0.06],
  [0.0605, 0.114],
  [0.057, 0.16],
  [0.045, 0.2],
  [0.03, 0.235],
  [0.0225, 0.254],
  [0.026, 0.29],
  [0.032, 0.33],
  [0.028, 0.36],
  [0.015, 0.378],
  [0.0001, 0.381],
];

export function createThreeRenderer(host: HTMLElement, onFail: () => void): BowlingRenderer {
  const lowStart = degraded || weakDevice();
  const renderer = new THREE.WebGLRenderer({ antialias: !lowStart, powerPreference: "high-performance" });
  renderer.setPixelRatio(lowStart ? 1 : Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.shadowMap.enabled = !lowStart;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.style.display = "block";
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.setAttribute("aria-hidden", "true");
  host.appendChild(renderer.domElement);
  const lost = (e: Event) => {
    e.preventDefault();
    onFail();
  };
  renderer.domElement.addEventListener("webglcontextlost", lost);

  const scene3 = new THREE.Scene();
  scene3.background = new THREE.Color(BOWLING_COLORS.sky);
  const camera = new THREE.PerspectiveCamera(38, 16 / 10, 0.05, 80);
  const deckCam = new THREE.PerspectiveCamera(30, 1, 0.05, 30);
  deckCam.position.set(0, 1.25, -LANE_LENGTH * M + 2.4);
  deckCam.lookAt(0, 0.12, -LANE_LENGTH * M - 0.35);

  scene3.add(new THREE.HemisphereLight(0xffffff, 0x3a2a1a, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(-1.5, 4, -LANE_LENGTH * M + 2);
  sun.target.position.set(0, 0, -LANE_LENGTH * M - 0.4);
  sun.castShadow = !lowStart;
  sun.shadow.mapSize.set(1024, 1024);
  const sc = sun.shadow.camera as THREE.OrthographicCamera;
  sc.left = -1.5;
  sc.right = 1.5;
  sc.top = 2;
  sc.bottom = -2;
  sc.near = 0.5;
  sc.far = 10;
  scene3.add(sun, sun.target);
  const laneLight = new THREE.DirectionalLight(0xfff4e0, 0.6);
  laneLight.position.set(0, 5, 3);
  scene3.add(laneLight);

  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);

  // The lane: maple boards (39 of them) with the arrows painted at 15 feet, and a darker approach behind the foul line.
  const laneLength = PIT_Y * M;
  const laneTex = keep(
    canvasTexture(256, 2048, (g) => {
      g.fillStyle = BOWLING_COLORS.lane;
      g.fillRect(0, 0, 256, 2048);
      for (let b = 0; b < 39; b++) {
        g.fillStyle = b % 2 ? BOWLING_COLORS.laneBoard : BOWLING_COLORS.lane;
        g.globalAlpha = 0.35;
        g.fillRect((b * 256) / 39, 0, 256 / 39, 2048);
      }
      g.globalAlpha = 1;
      // Arrows at 15 ft (y from the foul line) and dots at 7 ft: v = 1 at the foul line.
      g.fillStyle = BOWLING_COLORS.arrow;
      const vAt = (mm: number) => 2048 - (mm / PIT_Y) * 2048;
      for (let i = -3; i <= 3; i++) {
        const cx = 128 + (i * 5 * 256) / 39;
        const cy = vAt(4572 + Math.abs(i) * 300);
        g.beginPath();
        g.moveTo(cx, cy - 14);
        g.lineTo(cx - 3, cy + 6);
        g.lineTo(cx + 3, cy + 6);
        g.closePath();
        g.fill();
        g.beginPath();
        g.arc(cx, vAt(2134), 2, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = "#1f2937";
      g.fillRect(0, 2042, 256, 6);
    }),
  );
  const lane = new THREE.Mesh(keep(new THREE.PlaneGeometry(LANE_W, laneLength)), keep(new THREE.MeshStandardMaterial({ map: laneTex, roughness: 0.35, metalness: 0.05 })));
  lane.rotation.x = -Math.PI / 2;
  lane.position.set(0, 0, -laneLength / 2);
  lane.receiveShadow = true;
  scene3.add(lane);
  const approach = new THREE.Mesh(keep(new THREE.PlaneGeometry(LANE_W + 2 * GUTTER_W * M + 0.6, 5)), keep(new THREE.MeshStandardMaterial({ color: BOWLING_COLORS.approach, roughness: 0.6 })));
  approach.rotation.x = -Math.PI / 2;
  approach.position.set(0, -0.001, 2.5);
  scene3.add(approach);

  // Gutters, kickbacks, the pit and the curtain above the pins.
  const gutterMat = keep(new THREE.MeshStandardMaterial({ color: BOWLING_COLORS.gutter, roughness: 0.5 }));
  for (const side of [-1, 1]) {
    const gutter = new THREE.Mesh(keep(new THREE.PlaneGeometry(GUTTER_W * M, laneLength)), gutterMat);
    gutter.rotation.x = -Math.PI / 2;
    gutter.position.set(side * (LANE_HALF + GUTTER_W / 2) * M, -0.05, -laneLength / 2);
    scene3.add(gutter);
    const kick = new THREE.Mesh(keep(new THREE.BoxGeometry(0.04, 0.7, (PIT_Y - KICKBACK_FROM_Y) * M)), keep(new THREE.MeshStandardMaterial({ color: BOWLING_COLORS.kickback, roughness: 0.7 })));
    kick.position.set(side * ((LANE_HALF + GUTTER_W) * M + 0.02), 0.3, -((KICKBACK_FROM_Y + PIT_Y) / 2) * M);
    scene3.add(kick);
  }
  const pit = new THREE.Mesh(keep(new THREE.PlaneGeometry(3, 1.5)), keep(new THREE.MeshBasicMaterial({ color: BOWLING_COLORS.pit })));
  pit.rotation.x = -Math.PI / 2;
  pit.position.set(0, -0.15, PIT_Z - 0.75);
  scene3.add(pit);
  const backWall = new THREE.Mesh(keep(new THREE.PlaneGeometry(3, 1)), keep(new THREE.MeshBasicMaterial({ color: BOWLING_COLORS.pit })));
  backWall.position.set(0, 0.35, PIT_Z - 1.2);
  scene3.add(backWall);
  const curtainTex = keep(
    canvasTexture(256, 64, (g) => {
      g.fillStyle = "#1e3a8a";
      g.fillRect(0, 0, 256, 64);
      g.fillStyle = "#f59e0b";
      for (let i = 0; i < 8; i++) {
        g.beginPath();
        g.arc(16 + i * 32, 32, 9, 0, Math.PI * 2);
        g.fill();
      }
    }),
  );
  const curtain = new THREE.Mesh(keep(new THREE.PlaneGeometry(1.9, 0.5)), keep(new THREE.MeshBasicMaterial({ map: curtainTex })));
  curtain.position.set(0, 1.05, -LANE_LENGTH * M - 0.25);
  scene3.add(curtain);

  // Pins: one lathe body and two red neck bands, shared by all ten.
  const pinGeo = keep(new THREE.LatheGeometry(PIN_PROFILE.map(([r, y]) => new THREE.Vector2(r, y)), lowStart ? 14 : 22));
  const pinMat = keep(new THREE.MeshStandardMaterial({ color: BOWLING_COLORS.pin, roughness: 0.25 }));
  const bandGeo = keep(new THREE.CylinderGeometry(0.0262, 0.0242, 0.012, lowStart ? 12 : 18, 1, true));
  const bandMat = keep(new THREE.MeshStandardMaterial({ color: BOWLING_COLORS.pinBand, roughness: 0.4, side: THREE.DoubleSide }));
  const pins = PIN_SPOTS.map(() => {
    const group = new THREE.Group();
    const body = new THREE.Mesh(pinGeo, pinMat);
    body.castShadow = !lowStart;
    group.add(body);
    for (const y of [0.262, 0.282]) {
      const band = new THREE.Mesh(bandGeo, bandMat);
      band.position.y = y;
      group.add(band);
    }
    scene3.add(group);
    return group;
  });

  // The ball, with three finger holes so it visibly rolls.
  const ballMat = keep(new THREE.MeshStandardMaterial({ color: "#1d4ed8", roughness: 0.18, metalness: 0.1 }));
  const ball = new THREE.Mesh(keep(new THREE.SphereGeometry(BALL, lowStart ? 18 : 28, lowStart ? 14 : 20)), ballMat);
  ball.castShadow = !lowStart;
  const holeMat = keep(new THREE.MeshBasicMaterial({ color: "#0b0f17" }));
  const holeGeo = keep(new THREE.CircleGeometry(0.011, 10));
  for (const [x, y] of [
    [-0.022, 0.02],
    [0.022, 0.02],
    [0, -0.03],
  ]) {
    const hole = new THREE.Mesh(holeGeo, holeMat);
    hole.position.set(x, y, BALL * 0.995);
    ball.add(hole);
  }
  scene3.add(ball);

  // The aim guide: dots on the lane from the ball to the arrows.
  const dotGeo = keep(new THREE.CircleGeometry(0.018, 10));
  const dotMat = keep(new THREE.MeshBasicMaterial({ color: BOWLING_COLORS.guide }));
  const dots = Array.from({ length: 14 }, () => {
    const d = new THREE.Mesh(dotGeo, dotMat);
    d.rotation.x = -Math.PI / 2;
    scene3.add(d);
    return d;
  });

  // Reduced motion only: a thin ring around the ball so it stays easy to follow at the far end of the lane, where it is small.
  const ringMat = keep(new THREE.MeshBasicMaterial({ color: "#fde047", transparent: true, opacity: 0.85, depthTest: false, side: THREE.DoubleSide }));
  const ring = new THREE.Mesh(keep(new THREE.RingGeometry(0.9, 1, 32)), ringMat);
  ring.renderOrder = 10;
  ring.visible = false;
  scene3.add(ring);

  let scene: BowlingScene | null = null;
  let raf = 0;
  let playing: {
    frames: BowlingFrame[];
    falls: RollResult["falls"];
    timing: PlaybackTiming;
    start: number | null;
    done: () => void;
    onStart?: () => void;
    reduced: boolean;
    last: number | null;
    slow: number;
    seen: number;
  } | null = null;

  const size = () => ({ w: host.clientWidth || 320, h: host.clientHeight || 200 });
  const resize = () => {
    const { w, h } = size();
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };

  const setFov = (fov: number) => {
    if (camera.fov === fov) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  };

  const restCamera = () => {
    setFov(CAMERA_FOV);
    ring.visible = false;
    camera.position.set(0, 1.55, 3.2);
    camera.lookAt(0, 0, -9);
  };

  const render = () => {
    const { w, h } = size();
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, w, h);
    renderer.render(scene3, camera);
    // The inset close-up of the pin deck, top right (top left in the drawing buffer's flipped y: bottom-left origin).
    const iw = Math.round(w * 0.36);
    const ih = Math.round(iw * 0.8);
    deckCam.aspect = iw / ih;
    deckCam.updateProjectionMatrix();
    renderer.setScissorTest(true);
    renderer.setScissor(w - iw - 8, h - ih - 8, iw, ih);
    renderer.setViewport(w - iw - 8, h - ih - 8, iw, ih);
    renderer.render(scene3, deckCam);
    renderer.setScissorTest(false);
  };

  const placePin = (i: number, x: number, y: number, state: 0 | 1 | 2, fallT: number, dir: { dx: number; dy: number } | null) => {
    const pin = pins[i];
    pin.visible = state !== 2;
    pin.position.set(x * M, 0, -y * M);
    pin.quaternion.identity();
    if (state === 1 && dir) {
      const axis = new THREE.Vector3(-dir.dy, 0, -dir.dx).normalize();
      pin.quaternion.setFromAxisAngle(axis, (Math.PI / 2) * easeOut(fallT));
      pin.position.y = 0.01 * easeOut(fallT);
    }
  };

  const showStatic = () => {
    if (!scene) return;
    restCamera();
    for (let i = 0; i < 10; i++) {
      const up = (scene.standing & (1 << i)) !== 0;
      placePin(i, PIN_SPOTS[i].x, PIN_SPOTS[i].y, up ? 0 : 2, 0, null);
    }
    ballMat.color.set(scene.ballColor);
    const aim = scene.aim;
    ball.visible = !!aim;
    for (const d of dots) d.visible = !!aim;
    if (aim) {
      ball.position.set(aim.x * M, BALL, 0.25);
      ball.rotation.set(0, 0, 0);
      const dir = unitVector(9000 - aim.a);
      dots.forEach((d, k) => {
        const dist = ((k + 1) / dots.length) * AIM_GUIDE_MM;
        d.position.set((aim.x + dir.x * dist) * M, 0.002, -dir.y * dist * M);
      });
    }
    render();
  };

  const tick = (now: number) => {
    if (!playing || !scene) return;
    let starting = false;
    if (playing.start === null) {
      playing.start = now;
      starting = true;
    }
    if (playing.last !== null) {
      // Rendering quality only: slow frames drop the pixel ratio and shadows.
      playing.seen++;
      if (now - playing.last > 34) playing.slow++;
      if (!degraded && playing.seen >= 20 && playing.slow > playing.seen / 2) {
        degraded = true;
        renderer.setPixelRatio(1);
        sun.castShadow = false;
        renderer.shadowMap.enabled = false;
        resize();
      }
    }
    playing.last = now;
    const elapsed = now - playing.start;
    const simMs = simTimeAt(playing.timing, elapsed);
    const { frames, falls } = playing;
    const at = Math.min(frames.length - 1, simMs / 10);
    const i0 = Math.floor(at);
    const i1 = Math.min(frames.length - 1, i0 + 1);
    const u = at - i0;
    const f0 = frames[i0];
    const f1 = frames[i1];
    const bx = f0.bx + (f1.bx - f0.bx) * u;
    const by = f0.by + (f1.by - f0.by) * u;
    const prevZ = ball.position.z;
    const prevX = ball.position.x;
    ball.visible = by < PIT_Y + 200;
    ball.position.set(bx * M, f0.gutter ? BALL - 0.06 : BALL, -by * M);
    // The ball turns with the distance it rolls (down the lane, and sideways along a hook).
    ball.rotation.x -= Math.abs(ball.position.z - prevZ) / BALL;
    ball.rotation.z -= (ball.position.x - prevX) / BALL;
    f0.pins.forEach((p, i) => {
      const fall = falls.find((x) => x.pin === i);
      const t = fall ? (simMs - fall.step) / PIN_FALL_MS : 0;
      placePin(i, p.x, p.y, p.s, Math.max(0, Math.min(1, t)), fall ? { dx: fall.dx, dy: fall.dy } : null);
    });
    for (const d of dots) d.visible = false;
    // Follow the ball down the lane, then hold where the ball and the pin deck are both in frame (bowling-framing.ts).
    // Under reduced motion the camera is fixed instead (it frames the whole lane; nothing sweeps, zooms or shakes).
    const pose = playing.reduced ? staticCamera(camera.aspect) : followCamera(bx, by);
    if (playing.reduced) setFov(staticCamera(camera.aspect).fov);
    camera.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
    camera.lookAt(pose.look.x, pose.look.y, pose.look.z);
    if (playing.reduced) {
      ring.visible = ball.visible;
      ring.position.copy(ball.position);
      ring.scale.setScalar(Math.max(BALL * 1.7, ball.position.distanceTo(camera.position) * 0.022));
      ring.quaternion.copy(camera.quaternion);
    }
    render();
    if (starting) playing.onStart?.();
    if (elapsed >= playing.timing.totalRealMs) {
      const done = playing.done;
      playing = null;
      done();
      return;
    }
    raf = requestAnimationFrame(tick);
  };

  const raycaster = new THREE.Raycaster();
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  resize();
  restCamera();
  return {
    kind: "3d",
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
      playing = { frames, falls, timing: planTiming(frames), start: null, done: onDone, onStart, reduced: reducedMotion, last: null, slow: 0, seen: 0 };
      raf = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(raf);
      playing = null;
      showStatic();
    },
    toLane(clientX, clientY) {
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const hit = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(floor, hit)) return null;
      const x = hit.x / M;
      const y = -hit.z / M;
      if (y < 0 || y > PIT_Y || Math.abs(x) > LANE_HALF + GUTTER_W + 200) return null;
      return { x, y };
    },
    resize() {
      resize();
      if (!playing) showStatic();
    },
    dispose() {
      cancelAnimationFrame(raf);
      playing = null;
      renderer.domElement.removeEventListener("webglcontextlost", lost);
      for (const d of disposables) d.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
