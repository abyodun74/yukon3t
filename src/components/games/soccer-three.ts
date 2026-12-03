// The 3D Penalty Shootout pitch (Games hub Phase 7), drawn with three.js. Like the cue table (cue-three.ts), this is
// the ONLY shootout file that imports three, and soccer-pitch.tsx loads it with a dynamic import() only on the Games
// page, after a WebGL probe, so three never lands in any other route's bundle (soccer-guards.test.ts and
// gift-3d-assets.test.ts check the imports). Everything is original and procedural: grass, crowd, ball and shirt
// numbers are painted on canvases here (no images, no logos, no real club, kit, stadium or sponsor).
// Rendering only: a kick is fully resolved before playback (resolver.ts), so nothing here can change a result.
// - Camera behind the kicker, looking at the goal; pitch markings (goal line, six-yard box, penalty area, spot and
//   arc), stands behind and beside the goal, posts, crossbar and a net, a keeper (number on the front) who dives and a
//   striker (number on the back) who runs up.
// - Rendering is on demand (a scene change), plus a requestAnimationFrame loop only while a kick plays back.
// - Low-end phones: pixel ratio capped (1 on weak devices, no shadows), and if playback frames come slower than ~30 fps
//   the pixel ratio drops to 1 and shadows go off for the rest of the session (measured from requestAnimationFrame
//   timestamps, which only ever choose rendering quality).
// - A lost WebGL context calls onFail, and the pitch switches to the flat canvas.

import * as THREE from "three";
import { SOCCER_COLORS, SOCCER_FLIGHT_MS, SOCCER_HOLD_MS, SOCCER_RUNUP_MS } from "@/lib/games/soccer/palette";
import {
  BALL_RADIUS_CM,
  GOAL_HALF_WIDTH_CM,
  GOAL_HEIGHT_CM,
  KEEPER_ZONE_X_CM,
  KEEPER_ZONE_Y_CM,
  PENALTY_DISTANCE_CM,
  type Dive,
  type Kick,
  type KickResult,
} from "@/lib/games/soccer/resolver";
import { easeInOut, easeOut, type KitLook, type SoccerRenderer, type SoccerScene } from "@/components/games/soccer-renderer";

let degraded = false;

function weakDevice(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 3;
}

const GW = GOAL_HALF_WIDTH_CM / 100;
const GH = GOAL_HEIGHT_CM / 100;
const SPOT = PENALTY_DISTANCE_CM / 100;
const BR = BALL_RADIUS_CM / 100;
const NET_DEPTH = 2;

function canvasTexture(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  paint(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function shirtTexture(look: KitLook): THREE.CanvasTexture {
  return canvasTexture(128, 128, (g) => {
    g.fillStyle = look.shirt;
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = look.trim;
    g.fillRect(0, 0, 128, 10);
    g.fillStyle = look.numberInk;
    g.font = "800 72px system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(String(look.number), 64, 70);
  });
}

export function createThreeRenderer(host: HTMLElement, onFail: () => void): SoccerRenderer {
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
  scene3.background = new THREE.Color(SOCCER_COLORS.sky);
  scene3.fog = new THREE.Fog(SOCCER_COLORS.sky, 40, 90);
  const camera = new THREE.PerspectiveCamera(34, 16 / 10, 0.1, 200);
  camera.position.set(0, 1.75, SPOT + 5.2);
  camera.lookAt(0, 1.05, 0);

  scene3.add(new THREE.HemisphereLight(0xffffff, 0x224422, 1.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(-8, 18, 14);
  sun.castShadow = !lowStart;
  sun.shadow.mapSize.set(1024, 1024);
  const sc = sun.shadow.camera as THREE.OrthographicCamera;
  sc.left = -10;
  sc.right = 10;
  sc.top = 16;
  sc.bottom = -4;
  sc.near = 1;
  sc.far = 60;
  scene3.add(sun);

  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);

  // Pitch: striped grass, then the markings as thin strips just above it.
  const grassTex = keep(
    canvasTexture(64, 64, (g) => {
      g.fillStyle = SOCCER_COLORS.grass;
      g.fillRect(0, 0, 64, 64);
      g.fillStyle = SOCCER_COLORS.grassStripe;
      g.fillRect(0, 0, 64, 32);
    }),
  );
  grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping;
  grassTex.repeat.set(1, 10);
  const ground = new THREE.Mesh(keep(new THREE.PlaneGeometry(90, 70)), keep(new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 })));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, 0, 10);
  ground.receiveShadow = true;
  scene3.add(ground);

  const lineMat = keep(new THREE.MeshBasicMaterial({ color: SOCCER_COLORS.line }));
  const strip = (x1: number, z1: number, x2: number, z2: number) => {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const m = new THREE.Mesh(keep(new THREE.PlaneGeometry(len, 0.12)), lineMat);
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = -Math.atan2(z2 - z1, x2 - x1);
    m.position.set((x1 + x2) / 2, 0.006, (z1 + z2) / 2);
    scene3.add(m);
  };
  strip(-30, 0, 30, 0);
  for (const [half, depth] of [
    [9.16, 5.5],
    [20.16, 16.5],
  ]) {
    strip(-half, 0, -half, depth);
    strip(half, 0, half, depth);
    strip(-half, depth, half, depth);
  }
  const spot = new THREE.Mesh(keep(new THREE.CircleGeometry(0.15, 20)), lineMat);
  spot.rotation.x = -Math.PI / 2;
  spot.position.set(0, 0.007, SPOT);
  scene3.add(spot);
  const arcHalf = Math.acos((16.5 - SPOT) / 9.15);
  const arc = new THREE.Mesh(keep(new THREE.RingGeometry(9.09, 9.21, 48, 1, -Math.PI / 2 - arcHalf, 2 * arcHalf)), lineMat);
  arc.rotation.x = -Math.PI / 2;
  arc.position.set(0, 0.006, SPOT);
  scene3.add(arc);

  // Stands: tiers of painted crowd behind and beside the goal.
  const crowdTex = keep(
    canvasTexture(512, 128, (g) => {
      g.fillStyle = SOCCER_COLORS.standLow;
      g.fillRect(0, 0, 512, 128);
      // A fixed, deterministic pattern of heads and scarves (looks only).
      let s = 7;
      for (let y = 4; y < 128; y += 9) {
        for (let x = (y % 2) * 4; x < 512; x += 8) {
          s = (s * 1103515245 + 12345) & 0x7fffffff;
          g.fillStyle = SOCCER_COLORS.crowd[s % SOCCER_COLORS.crowd.length];
          g.fillRect(x, y, 5, 6);
        }
      }
    }),
  );
  crowdTex.wrapS = THREE.RepeatWrapping;
  const crowdMat = keep(new THREE.MeshStandardMaterial({ map: crowdTex, roughness: 1 }));
  const roofMat = keep(new THREE.MeshStandardMaterial({ color: SOCCER_COLORS.standHigh, roughness: 0.9 }));
  for (let tier = 0; tier < 3; tier++) {
    const back = new THREE.Mesh(keep(new THREE.PlaneGeometry(70, 4)), crowdMat);
    back.position.set(0, 2.2 + tier * 3.4, -12 - tier * 4);
    back.rotation.x = -0.45;
    scene3.add(back);
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(keep(new THREE.PlaneGeometry(40, 4)), crowdMat);
      wing.position.set(side * (28 + tier * 4), 2.2 + tier * 3.4, 6);
      wing.rotation.y = -side * Math.PI / 2;
      wing.rotation.x = 0;
      scene3.add(wing);
    }
  }
  const roof = new THREE.Mesh(keep(new THREE.BoxGeometry(80, 0.6, 8)), roofMat);
  roof.position.set(0, 13, -24);
  scene3.add(roof);

  // Goal: posts, crossbar, a back frame and the net.
  const postMat = keep(new THREE.MeshStandardMaterial({ color: SOCCER_COLORS.post, roughness: 0.4 }));
  const postGeo = keep(new THREE.CylinderGeometry(0.06, 0.06, GH + 0.06, 16));
  for (const side of [-1, 1]) {
    const p = new THREE.Mesh(postGeo, postMat);
    p.position.set(side * (GW + 0.06), (GH + 0.06) / 2, 0);
    p.castShadow = true;
    scene3.add(p);
  }
  const bar = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.06, 0.06, 2 * GW + 0.24, 16)), postMat);
  bar.rotation.z = Math.PI / 2;
  bar.position.set(0, GH + 0.06, 0);
  bar.castShadow = true;
  scene3.add(bar);
  const net = new THREE.Group();
  const netPts: THREE.Vector3[] = [];
  const step = 0.16;
  // Back, top (sloping), and the two sides.
  for (let x = -GW; x <= GW + 0.001; x += step) netPts.push(new THREE.Vector3(x, 0, -NET_DEPTH), new THREE.Vector3(x, GH - 0.3, -NET_DEPTH));
  for (let y = 0; y <= GH - 0.3 + 0.001; y += step) netPts.push(new THREE.Vector3(-GW, y, -NET_DEPTH), new THREE.Vector3(GW, y, -NET_DEPTH));
  for (let x = -GW; x <= GW + 0.001; x += step) netPts.push(new THREE.Vector3(x, GH, 0), new THREE.Vector3(x, GH - 0.3, -NET_DEPTH));
  for (const side of [-1, 1]) {
    for (let z = 0; z >= -NET_DEPTH - 0.001; z -= step) netPts.push(new THREE.Vector3(side * GW, 0, z), new THREE.Vector3(side * GW, GH - (0.3 * -z) / NET_DEPTH, z));
    for (let y = 0; y <= GH; y += step) netPts.push(new THREE.Vector3(side * GW, y, 0), new THREE.Vector3(side * GW, Math.min(y, GH - 0.3), -NET_DEPTH));
  }
  const netLines = new THREE.LineSegments(
    keep(new THREE.BufferGeometry().setFromPoints(netPts)),
    keep(new THREE.LineBasicMaterial({ color: SOCCER_COLORS.net, transparent: true, opacity: 0.55 })),
  );
  net.add(netLines);
  scene3.add(net);

  // Players: simple, original box figures (legs, shorts, shirt with the number, arms, head).
  const skin = keep(new THREE.MeshStandardMaterial({ color: "#c68a5a", roughness: 0.8 }));
  const sock = keep(new THREE.MeshStandardMaterial({ color: "#f4f4f5", roughness: 0.8 }));
  const makeFigure = (look: KitLook) => {
    const group = new THREE.Group();
    const shirtFront = keep(new THREE.MeshStandardMaterial({ map: keep(shirtTexture(look)), roughness: 0.8 }));
    const shirtPlain = keep(new THREE.MeshStandardMaterial({ color: look.shirt, roughness: 0.8 }));
    const shortsMat = keep(new THREE.MeshStandardMaterial({ color: look.shorts, roughness: 0.8 }));
    const box = (w: number, h: number, d: number, mat: THREE.Material | THREE.Material[], x: number, y: number, z = 0, parent: THREE.Object3D = group) => {
      const m = new THREE.Mesh(keep(new THREE.BoxGeometry(w, h, d)), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      parent.add(m);
      return m;
    };
    const legL = new THREE.Group();
    legL.position.set(-0.11, 0.85, 0);
    group.add(legL);
    const legR = new THREE.Group();
    legR.position.set(0.11, 0.85, 0);
    group.add(legR);
    box(0.14, 0.85, 0.16, sock, 0, -0.425, 0, legL);
    box(0.14, 0.85, 0.16, sock, 0, -0.425, 0, legR);
    box(0.42, 0.28, 0.24, shortsMat, 0, 0.92);
    // Box faces: +x, -x, +y, -y, +z (towards the camera: the number), -z.
    box(0.46, 0.6, 0.26, [shirtPlain, shirtPlain, shirtPlain, shirtPlain, shirtFront, shirtPlain], 0, 1.35);
    const armL = new THREE.Group();
    armL.position.set(-0.3, 1.6, 0);
    group.add(armL);
    const armR = new THREE.Group();
    armR.position.set(0.3, 1.6, 0);
    group.add(armR);
    box(0.12, 0.6, 0.14, shirtPlain, 0, -0.3, 0, armL);
    box(0.12, 0.6, 0.14, shirtPlain, 0, -0.3, 0, armR);
    const head = new THREE.Mesh(keep(new THREE.SphereGeometry(0.13, 16, 12)), skin);
    head.position.set(0, 1.82, 0);
    head.castShadow = true;
    group.add(head);
    scene3.add(group);
    return { group, armL, armR, legL, legR };
  };
  let keeper: ReturnType<typeof makeFigure> | null = null;
  let striker: ReturnType<typeof makeFigure> | null = null;
  let looks = "";

  // Ball.
  const ballTex = keep(
    canvasTexture(128, 64, (g) => {
      g.fillStyle = SOCCER_COLORS.ball;
      g.fillRect(0, 0, 128, 64);
      g.fillStyle = SOCCER_COLORS.ballPatch;
      for (const [x, y] of [
        [16, 16],
        [48, 40],
        [80, 16],
        [112, 40],
        [32, 56],
        [96, 56],
        [64, 4],
      ]) {
        g.beginPath();
        g.arc(x, y, 7, 0, Math.PI * 2);
        g.fill();
      }
    }),
  );
  const ball = new THREE.Mesh(keep(new THREE.SphereGeometry(BR, 24, 16)), keep(new THREE.MeshStandardMaterial({ map: ballTex, roughness: 0.45 })));
  ball.castShadow = true;
  scene3.add(ball);

  // Aim marker and dive highlight on the goal plane.
  const aimMat = keep(new THREE.MeshBasicMaterial({ color: SOCCER_COLORS.aim, side: THREE.DoubleSide }));
  const aimRing = new THREE.Mesh(keep(new THREE.RingGeometry(0.15, 0.22, 32)), aimMat);
  const aimCross = new THREE.Group();
  for (const r of [0, Math.PI / 2]) {
    const bar2 = new THREE.Mesh(keep(new THREE.PlaneGeometry(0.6, 0.04)), aimMat);
    bar2.rotation.z = r;
    aimCross.add(bar2);
  }
  aimRing.add(aimCross);
  aimRing.visible = false;
  scene3.add(aimRing);
  const zone = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(2.4, 1.2)),
    keep(new THREE.MeshBasicMaterial({ color: SOCCER_COLORS.diveZone, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })),
  );
  zone.visible = false;
  scene3.add(zone);

  let scene: SoccerScene | null = null;
  let raf = 0;
  let playing: { kick: Kick; result: KickResult; start: number | null; done: () => void; last: number | null; slow: number; seen: number } | null = null;

  const resize = () => {
    const w = host.clientWidth || 320;
    const h = host.clientHeight || 200;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Narrow screens: pull back a little so both posts stay in view.
    camera.position.set(0.9, 2.4, SPOT + (camera.aspect < 1.3 ? 8 : 6));
    camera.lookAt(0, 1.1, 0);
    camera.updateProjectionMatrix();
  };

  const render = () => renderer.render(scene3, camera);

  /** Poses the keeper for a dive, t = 0 standing .. 1 fully dived. */
  const poseKeeper = (dive: Dive | null, t: number) => {
    if (!keeper) return;
    const g = keeper.group;
    g.position.set(0, 0, 0.35);
    g.rotation.set(0, 0, 0);
    keeper.armL.rotation.set(0, 0, 0.35);
    keeper.armR.rotation.set(0, 0, -0.35);
    if (!dive || t <= 0) return;
    const side = dive.col === 0 ? -1 : dive.col === 2 ? 1 : 0;
    const high = dive.row === 1;
    if (side === 0) {
      g.position.y = (high ? 0.45 : -0.15) * t;
      keeper.armL.rotation.z = (high ? 2.9 : 1.2) * t + 0.35 * (1 - t);
      keeper.armR.rotation.z = -((high ? 2.9 : 1.2) * t + 0.35 * (1 - t));
      return;
    }
    const reach = (KEEPER_ZONE_X_CM[dive.col] / 100) * 0.8;
    g.position.x = reach * t;
    g.position.y = (high ? KEEPER_ZONE_Y_CM[1] / 100 - 0.95 : 0.05) * t;
    g.rotation.z = -side * (high ? 1.15 : 1.4) * t;
    keeper.armL.rotation.z = 2.9 * t + 0.35 * (1 - t);
    keeper.armR.rotation.z = -(2.9 * t + 0.35 * (1 - t));
  };

  const poseStriker = (t: number, kickT: number) => {
    if (!striker) return;
    // Off to the left of the ball, so the goal stays in view behind them.
    striker.group.position.set(-1.3 + 0.7 * t, 0, SPOT + 1.1 - 0.7 * t);
    striker.group.rotation.set(0, 0.35 * (1 - t), 0);
    striker.legR.rotation.x = -0.9 * kickT * (1 - kickT) * 4 * 0.6;
  };

  /** Where the ball rests after a kick (goal: in the net; a save or a miss: bounced away). */
  const restBall = (result: KickResult): [number, number, number] => {
    const x = result.x / 100;
    const y = result.y / 100;
    switch (result.outcome) {
      case "goal":
        return [x * 0.95, BR, -NET_DEPTH + 0.3];
      case "saved":
        return [x * 0.6, BR, 2.2];
      case "post":
        return [x * 1.25, BR, 1.6];
      case "bar":
        return [x * 0.8, BR, 3];
      case "wide":
        return [x * 1.6, BR, -4];
      default:
        return [x * 1.3, Math.min(6, y + 2.5), -6];
    }
  };

  const ensureFigures = () => {
    if (!scene) return;
    const key = JSON.stringify([scene.kicker, scene.keeper]);
    if (key === looks) return;
    looks = key;
    for (const f of [keeper, striker]) if (f) scene3.remove(f.group);
    keeper = makeFigure(scene.keeper);
    striker = makeFigure(scene.kicker);
  };

  const showStatic = () => {
    if (!scene) return;
    ensureFigures();
    const result = scene.result;
    if (result) {
      poseKeeper(result.dive, 1);
      poseStriker(1, 0);
      const [x, y, z] = restBall(result);
      ball.position.set(x, y, z);
    } else {
      poseKeeper(null, 0);
      poseStriker(0, 0);
      ball.position.set(0, BR, SPOT);
    }
    net.scale.set(1, 1, 1);
    aimRing.visible = !!scene.aim;
    if (scene.aim) aimRing.position.set(scene.aim.x / 100, scene.aim.y / 100, 0.05);
    zone.visible = !!scene.dive;
    if (scene.dive) zone.position.set(KEEPER_ZONE_X_CM[scene.dive.col] / 100, KEEPER_ZONE_Y_CM[scene.dive.row] / 100, 0.06);
    render();
  };

  const tick = (now: number) => {
    if (!playing || !scene) return;
    if (playing.start === null) playing.start = now;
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
    const t = now - playing.start;
    const { kick, result } = playing;
    const run = easeOut(t / SOCCER_RUNUP_MS);
    const kickT = Math.min(1, Math.max(0, (t - SOCCER_RUNUP_MS * 0.7) / (SOCCER_RUNUP_MS * 0.6)));
    poseStriker(run, kickT);
    const f = Math.min(1, Math.max(0, (t - SOCCER_RUNUP_MS) / SOCCER_FLIGHT_MS));
    const tx = result.x / 100;
    const ty = result.y / 100;
    if (t < SOCCER_RUNUP_MS + SOCCER_FLIGHT_MS) {
      // A quadratic curve from the spot to where the ball crosses the line; curl bows it the other way first.
      const e = easeOut(f);
      const cx = tx * 0.5 - kick.curl * 0.35;
      const cy = Math.max(ty, 0.3) * 0.7 + 0.25;
      const cz = SPOT / 2;
      const u = 1 - e;
      ball.position.set(u * u * 0 + 2 * u * e * cx + e * e * tx, u * u * BR + 2 * u * e * cy + e * e * ty, u * u * SPOT + 2 * u * e * cz + e * e * 0);
      ball.rotation.x -= 0.35;
    } else {
      const h = Math.min(1, (t - SOCCER_RUNUP_MS - SOCCER_FLIGHT_MS) / (SOCCER_HOLD_MS * 0.7));
      const [rx, ry, rz] = restBall(result);
      const e = easeOut(h);
      ball.position.set(tx + (rx - tx) * e, ty + (ry - ty) * e, rz * e);
      if (result.outcome === "goal") net.scale.z = 1 + 0.18 * Math.sin(Math.PI * h);
    }
    poseKeeper(result.dive, easeInOut((t - SOCCER_RUNUP_MS - SOCCER_FLIGHT_MS * 0.15) / (SOCCER_FLIGHT_MS * 0.8)));
    render();
    if (t >= SOCCER_RUNUP_MS + SOCCER_FLIGHT_MS + SOCCER_HOLD_MS) {
      const done = playing.done;
      playing = null;
      showStatic();
      done();
      return;
    }
    raf = requestAnimationFrame(tick);
  };

  const raycaster = new THREE.Raycaster();
  const goalPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);

  resize();
  return {
    kind: "3d",
    setScene(next) {
      scene = next;
      if (!playing) showStatic();
    },
    play(kick, result, onDone) {
      cancelAnimationFrame(raf);
      if (scene) scene = { ...scene, aim: null, dive: null, result };
      ensureFigures();
      aimRing.visible = zone.visible = false;
      playing = { kick, result, start: null, done: onDone, last: null, slow: 0, seen: 0 };
      raf = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(raf);
      playing = null;
      showStatic();
    },
    toGoal(clientX, clientY) {
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const hit = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(goalPlane, hit)) return null;
      const x = hit.x * 100;
      const y = hit.y * 100;
      if (Math.abs(x) > GOAL_HALF_WIDTH_CM + 150 || y < -60 || y > GOAL_HEIGHT_CM + 120) return null;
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
