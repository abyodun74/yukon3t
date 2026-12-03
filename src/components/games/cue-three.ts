// The 3D cue table (Pool and Snooker, Games hub Phase 5), drawn with three.js. This is the ONLY file of the cue games
// that imports three, and cue-table.tsx loads it with a dynamic import() only on the Games page, after it has checked
// that WebGL works, so three never lands in any other route's bundle (cue-guards.test.ts checks the imports). Everything
// is original and procedural: cloth, wood and ball textures are painted on canvases here (no images, no logos).
// Rendering only: shots are fully simulated before playback (physics.ts), so nothing here can change a result.
// - Two views: "behind" (a camera behind the cue ball along the aim) and "above" (top-down, for aiming and placing).
// - Rendering is on demand (a scene change), plus a requestAnimationFrame loop only while a shot plays back.
// - Low-end phones: pixel ratio capped (1 on weak devices), and if playback frames come slower than ~30 fps the pixel
//   ratio drops to 1 and shadows go off for the rest of the session (measured from requestAnimationFrame timestamps,
//   which only ever choose rendering quality).
// - A lost WebGL context calls onFail, and the board switches to the 2D canvas.

import * as THREE from "three";
import { ballLook, CUE_COLORS, CUE_PLAYBACK_SPEED } from "@/lib/games/cue/palette";
import { unitVector } from "@/lib/games/cue/det-math";
import type { ShotFrames } from "@/lib/games/cue/physics";
import { tableFor, POOL_HEAD_STRING_X, SNOOKER_BAULK_X, SNOOKER_D_RADIUS, type CueGameKey, type Point } from "@/lib/games/cue/table";
import { framePos, type CueRenderer, type CueScene, type CueView } from "@/components/games/cue-renderer";

let degraded = false;

function weakDevice(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 3;
}

function ballTexture(game: CueGameKey, id: number): THREE.CanvasTexture {
  const look = ballLook(game, id);
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = look.stripe ? "#ffffff" : look.body;
  g.fillRect(0, 0, 256, 128);
  if (look.stripe) {
    g.fillStyle = look.body;
    g.fillRect(0, 40, 256, 48);
  }
  if (look.label) {
    for (const u of [64, 192]) {
      g.fillStyle = CUE_COLORS.labelDisc;
      g.beginPath();
      g.ellipse(u, 64, 22, 20, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = CUE_COLORS.labelInk;
      g.font = "700 26px system-ui, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(look.label, u, 66);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function clothTexture(game: CueGameKey): THREE.CanvasTexture {
  const colors = CUE_COLORS[game];
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = colors.cloth;
  g.fillRect(0, 0, 256, 256);
  // A fine, fixed weave (a deterministic pattern: no randomness needed for looks either).
  g.globalAlpha = 0.06;
  g.fillStyle = "#000000";
  for (let y = 0; y < 256; y += 2) for (let x = (y / 2) % 4; x < 256; x += 4) g.fillRect(x, y, 1, 1);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(12, 6);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function woodTexture(game: CueGameKey): THREE.CanvasTexture {
  const colors = CUE_COLORS[game];
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = colors.rail;
  g.fillRect(0, 0, 512, 64);
  g.strokeStyle = colors.railLight;
  g.globalAlpha = 0.35;
  for (let i = 0; i < 18; i++) {
    g.lineWidth = 1 + (i % 3);
    g.beginPath();
    const y = 4 + i * 3.4;
    g.moveTo(0, y);
    for (let x = 0; x <= 512; x += 32) g.lineTo(x, y + Math.sin(x / 60 + i) * 2.5);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createThreeRenderer(host: HTMLElement, game: CueGameKey, onFail: () => void): CueRenderer {
  const spec = tableFor(game);
  const W = spec.width;
  const H = spec.height;
  const R = spec.ballRadius;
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
  scene3.background = new THREE.Color("#10151a");
  const camera = new THREE.PerspectiveCamera(38, 16 / 10, 10, 30000);

  scene3.add(new THREE.HemisphereLight(0xffffff, 0x223322, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(-W * 0.15, 2600, H * 0.3);
  key.castShadow = !lowStart;
  key.shadow.mapSize.set(1024, 1024);
  const sc = key.shadow.camera as THREE.OrthographicCamera;
  sc.left = -W / 2 - 200;
  sc.right = W / 2 + 200;
  sc.top = H / 2 + 200;
  sc.bottom = -H / 2 - 200;
  sc.near = 100;
  sc.far = 6000;
  scene3.add(key);

  // Table: cloth, cushions, frame, pockets, markings.
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);
  const cloth = new THREE.Mesh(
    keep(new THREE.BoxGeometry(W + 4 * R, 30, H + 4 * R)),
    keep(new THREE.MeshStandardMaterial({ map: keep(clothTexture(game)), roughness: 0.95 })),
  );
  cloth.position.set(0, -15, 0);
  cloth.receiveShadow = true;
  scene3.add(cloth);
  const wood = keep(new THREE.MeshStandardMaterial({ map: keep(woodTexture(game)), roughness: 0.6 }));
  const cushionMat = keep(new THREE.MeshStandardMaterial({ color: CUE_COLORS[game].clothDark, roughness: 0.9 }));
  const rail = W * 0.045;
  const cushionH = R * 1.3;
  const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(keep(new THREE.BoxGeometry(w, h, d)), mat);
    m.position.set(x, y, z);
    m.castShadow = false;
    m.receiveShadow = true;
    scene3.add(m);
  };
  for (const k of spec.cushions) {
    const len = Math.hypot(k.bx - k.ax, k.by - k.ay);
    const cx = (k.ax + k.bx) / 2 - W / 2 - k.nx * R * 0.5;
    const cz = (k.ay + k.by) / 2 - H / 2 - k.ny * R * 0.5;
    if (k.nx === 0) addBox(len, cushionH, R, cx, cushionH / 2, cz, cushionMat);
    else addBox(R, cushionH, len, cx, cushionH / 2, cz, cushionMat);
  }
  const frameY = cushionH / 2;
  addBox(W + 2 * rail + 2 * R, cushionH * 1.1, rail, 0, frameY, -H / 2 - R - rail / 2, wood);
  addBox(W + 2 * rail + 2 * R, cushionH * 1.1, rail, 0, frameY, H / 2 + R + rail / 2, wood);
  addBox(rail, cushionH * 1.1, H + 2 * R, -W / 2 - R - rail / 2, frameY, 0, wood);
  addBox(rail, cushionH * 1.1, H + 2 * R, W / 2 + R + rail / 2, frameY, 0, wood);
  const pocketMat = keep(new THREE.MeshBasicMaterial({ color: CUE_COLORS[game].pocket }));
  for (const p of spec.pockets) {
    const m = new THREE.Mesh(keep(new THREE.CylinderGeometry(R * (p.kind === "corner" ? 2.1 : 1.9), R * 1.6, 8, 28)), pocketMat);
    m.position.set(p.x - W / 2, 1, p.y - H / 2);
    scene3.add(m);
  }
  const lineMat = keep(new THREE.LineBasicMaterial({ color: CUE_COLORS[game].line, transparent: true, opacity: 0.7 }));
  const linePts: THREE.Vector3[] = [];
  if (game === "pool") linePts.push(new THREE.Vector3(POOL_HEAD_STRING_X - W / 2, 1, -H / 2), new THREE.Vector3(POOL_HEAD_STRING_X - W / 2, 1, H / 2));
  else {
    linePts.push(new THREE.Vector3(SNOOKER_BAULK_X - W / 2, 1, -H / 2), new THREE.Vector3(SNOOKER_BAULK_X - W / 2, 1, H / 2));
  }
  scene3.add(new THREE.LineSegments(keep(new THREE.BufferGeometry().setFromPoints(linePts)), lineMat));
  if (game === "snooker") {
    const d: THREE.Vector3[] = [];
    for (let i = 0; i <= 32; i++) {
      const a = Math.PI / 2 + (Math.PI * i) / 32;
      d.push(new THREE.Vector3(SNOOKER_BAULK_X - W / 2 + Math.cos(a) * SNOOKER_D_RADIUS, 1, Math.sin(a) * SNOOKER_D_RADIUS));
    }
    scene3.add(new THREE.Line(keep(new THREE.BufferGeometry().setFromPoints(d)), lineMat));
  }

  // Balls (meshes made on first sight of an id).
  const ballGeo = keep(new THREE.SphereGeometry(R, 32, 20));
  const meshes = new Map<number, THREE.Mesh>();
  // The texture's two number discs sit on the sphere's equator at +z and -z: turned a quarter about x, one faces up, so
  // a ball at rest shows its number from above.
  const numberUp = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  const meshFor = (id: number) => {
    let m = meshes.get(id);
    if (!m) {
      const tex = keep(ballTexture(game, id));
      m = new THREE.Mesh(ballGeo, keep(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.25, metalness: 0.02 })));
      m.castShadow = true;
      m.quaternion.copy(numberUp);
      scene3.add(m);
      meshes.set(id, m);
    }
    return m;
  };

  // Aim helpers.
  const aimMat = keep(new THREE.LineDashedMaterial({ color: CUE_COLORS.aim, dashSize: R * 0.6, gapSize: R * 0.4 }));
  const aimLine = new THREE.Line(keep(new THREE.BufferGeometry()), aimMat);
  const ringMat = keep(new THREE.LineBasicMaterial({ color: CUE_COLORS.aim }));
  const ringPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 40; i++) ringPts.push(new THREE.Vector3(Math.cos((i / 40) * Math.PI * 2) * R, 0, Math.sin((i / 40) * Math.PI * 2) * R));
  const ghostRing = new THREE.Line(keep(new THREE.BufferGeometry().setFromPoints(ringPts)), ringMat);
  const objectLine = new THREE.Line(keep(new THREE.BufferGeometry()), ringMat);
  const cueStick = new THREE.Mesh(
    keep(new THREE.CylinderGeometry(R * 0.18, R * 0.34, R * 30, 16)),
    keep(new THREE.MeshStandardMaterial({ color: "#d9b27a", roughness: 0.5 })),
  );
  const placeMesh = new THREE.Mesh(ballGeo, keep(new THREE.MeshStandardMaterial({ color: CUE_COLORS.cueBall, transparent: true, opacity: 0.55 })));
  const crossMat = keep(new THREE.LineBasicMaterial({ color: CUE_COLORS.aimInvalid }));
  const cross = new THREE.LineSegments(
    keep(new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-R, 0, -R),
      new THREE.Vector3(R, 0, R),
      new THREE.Vector3(R, 0, -R),
      new THREE.Vector3(-R, 0, R),
    ])),
    crossMat,
  );
  for (const o of [aimLine, ghostRing, objectLine, cueStick, placeMesh, cross]) {
    o.visible = false;
    scene3.add(o);
  }

  let scene: CueScene | null = null;
  let view: CueView = "behind";
  let raf = 0;
  let playing: { frames: ShotFrames; ids: readonly number[]; start: number | null; done: () => void; last: number | null; slow: number; seen: number } | null = null;
  const last = new Map<number, [number, number]>();

  const resize = () => {
    const w = host.clientWidth || 320;
    const h = host.clientHeight || 200;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };

  const placeCamera = () => {
    if (!scene) return;
    const cue = scene.balls.find((b) => b.id === 0);
    const from = scene.aim?.from ?? scene.place ?? (cue && cue.on ? { x: cue.x, y: cue.y } : null);
    if (view === "above" || !from || !scene.aim) {
      const fitW = (W + 2 * rail) / camera.aspect;
      const half = Math.max(fitW, H + 2 * rail) / 2 + 60;
      const dist = half / Math.tan((camera.fov * Math.PI) / 360);
      camera.position.set(0, dist, 0.001);
      camera.up.set(0, 0, -1);
      camera.lookAt(0, 0, 0);
      return;
    }
    const d = unitVector(scene.aim.angle);
    camera.up.set(0, 1, 0);
    camera.position.set(from.x - W / 2 - d.x * 1150, 560, from.y - H / 2 - d.y * 1150);
    camera.lookAt(from.x - W / 2 + d.x * 700, 0, from.y - H / 2 + d.y * 700);
  };

  const render = () => renderer.render(scene3, camera);

  const showStatic = () => {
    if (!scene) return;
    const seen = new Set<number>();
    for (const b of scene.balls) {
      const m = meshFor(b.id);
      seen.add(b.id);
      m.visible = b.on && !(b.id === 0 && scene.hideCue);
      m.position.set(b.x - W / 2, R, b.y - H / 2);
      m.quaternion.copy(numberUp);
      last.set(b.id, [b.x, b.y]);
    }
    for (const [id, m] of meshes) if (!seen.has(id)) m.visible = false;
    const aim = scene.aim;
    aimLine.visible = ghostRing.visible = cueStick.visible = !!aim;
    objectLine.visible = !!aim?.guide.objectDir;
    if (aim) {
      const { from, guide, angle } = aim;
      (aimLine.geometry as THREE.BufferGeometry).setFromPoints([
        new THREE.Vector3(from.x - W / 2, R, from.y - H / 2),
        new THREE.Vector3(guide.ghost.x - W / 2, R, guide.ghost.y - H / 2),
      ]);
      aimLine.computeLineDistances();
      ghostRing.position.set(guide.ghost.x - W / 2, R * 0.2, guide.ghost.y - H / 2);
      if (guide.objectDir) {
        const ox = guide.ghost.x + guide.objectDir.x * 2 * R;
        const oy = guide.ghost.y + guide.objectDir.y * 2 * R;
        (objectLine.geometry as THREE.BufferGeometry).setFromPoints([
          new THREE.Vector3(ox - W / 2, R, oy - H / 2),
          new THREE.Vector3(ox + guide.objectDir.x * R * 6 - W / 2, R, oy + guide.objectDir.y * R * 6 - H / 2),
        ]);
      }
      const d = unitVector(angle);
      const back = R * 16.5;
      cueStick.position.set(from.x - W / 2 - d.x * back, R * 1.6, from.y - H / 2 - d.y * back);
      // The cylinder's thin end is +y: point it at the ball, the butt raised slightly.
      const dir = new THREE.Vector3(d.x, -0.08, d.y).normalize();
      cueStick.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    }
    const place = scene.place;
    placeMesh.visible = !!place;
    cross.visible = !!place && !place.valid;
    if (place) {
      placeMesh.position.set(place.x - W / 2, R, place.y - H / 2);
      cross.position.set(place.x - W / 2, R * 2.1, place.y - H / 2);
    }
    placeCamera();
    render();
  };

  const tick = (now: number) => {
    if (!playing || !scene) return;
    if (playing.start === null) playing.start = now;
    if (playing.last !== null) {
      // Rendering quality only: slow frames drop the pixel ratio and shadows.
      playing.seen++;
      if (now - playing.last > 34) playing.slow++;
      if (!degraded && playing.seen >= 30 && playing.slow > playing.seen / 2) {
        degraded = true;
        renderer.setPixelRatio(1);
        key.castShadow = false;
        renderer.shadowMap.enabled = false;
        resize();
      }
    }
    playing.last = now;
    const { frames, ids } = playing;
    const framesPerMs = (frames.hz / frames.every / 1000) * CUE_PLAYBACK_SPEED;
    const f = (now - playing.start) * framesPerMs;
    if (f >= frames.count - 1) {
      const done = playing.done;
      playing = null;
      showStatic();
      done();
      return;
    }
    const i = Math.floor(f);
    const t = f - i;
    for (let k = 0; k < frames.balls; k++) {
      const m = meshFor(ids[k]);
      const a = framePos(frames, i, k);
      const b = framePos(frames, i + 1, k);
      if (!a || (!b && t >= 0.5)) {
        m.visible = false;
        continue;
      }
      const x = b ? a[0] + (b[0] - a[0]) * t : a[0];
      const y = b ? a[1] + (b[1] - a[1]) * t : a[1];
      m.visible = true;
      const prev = last.get(ids[k]);
      if (prev) {
        // Roll: turn about the horizontal axis across the motion, by distance / radius.
        const dx = x - prev[0];
        const dy = y - prev[1];
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 0.01) {
          const axis = new THREE.Vector3(dy, 0, -dx).normalize();
          m.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, dist / R));
        }
      }
      last.set(ids[k], [x, y]);
      m.position.set(x - W / 2, R, y - H / 2);
    }
    render();
    raf = requestAnimationFrame(tick);
  };

  const raycaster = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -R);

  resize();
  return {
    kind: "3d",
    setScene(next) {
      scene = next;
      if (!playing) showStatic();
    },
    setView(next) {
      view = next;
      if (!playing) showStatic();
    },
    play(frames, ids, onDone) {
      cancelAnimationFrame(raf);
      aimLine.visible = ghostRing.visible = objectLine.visible = cueStick.visible = placeMesh.visible = cross.visible = false;
      playing = { frames, ids, start: null, done: onDone, last: null, slow: 0, seen: 0 };
      raf = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(raf);
      playing = null;
      showStatic();
    },
    toTable(clientX, clientY): Point | null {
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const hit = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(plane, hit)) return null;
      const x = hit.x + W / 2;
      const y = hit.z + H / 2;
      if (x < -rail || y < -rail || x > W + rail || y > H + rail) return null;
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
