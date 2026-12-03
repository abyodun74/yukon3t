// The 3D Ghost Racing view (Games hub Phase 8), drawn with three.js. Like the cue table (cue-three.ts) and the shootout
// pitch (soccer-three.ts), this is the ONLY racing file that imports three, and racing-stage.tsx loads it with a dynamic
// import() only on the Games page, after a WebGL probe, so three never lands in any other route's bundle
// (racing-guards.test.ts, cue-guards.test.ts and gift-3d-assets.test.ts check the imports). Everything is original and
// procedural, built from the track's own centre line (racing/tracks.ts): the road ribbon with centre dashes, red and white
// kerbs, run-off grass, barriers, a chequered finish line under a gantry, grandstands with a painted crowd along the main
// straight, simple trees, a sky gradient; low-poly cars in their colours with their number on the roof and both sides;
// the ghost car drawn see-through (GHOST_OPACITY) and never solid.
// Rendering only: the stage hands it the simulation's state between two ticks (racing/runner.ts), so nothing here can
// change a race. The camera is a chase camera behind and above the car (smoothed); on a barrier touch it shakes a little
// and on the grass a few dust puffs rise, neither under reduced motion.
// Low-end phones: pixel ratio capped (1 on weak devices, no shadows), and when frames keep coming slower than ~22 fps the
// pixel ratio drops to 1 and shadows go off for the rest of the session (counted from frame times, which only ever choose
// rendering quality, never the simulation's ticks). A lost WebGL context calls onFail: the stage switches to the flat view.

import * as THREE from "three";
import { GHOST_OPACITY, RACING_COLORS, type CarLook } from "@/lib/games/racing/palette";
import { seededRandom } from "@/lib/games/seeded";
import { centreLine, paintNumber, pointNormals, widthsOf, type RaceFrame, type RacingRenderer, type RendererSetup } from "@/components/games/racing-renderer";

let degraded = false;

function weakDevice(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 3;
}

function canvasTexture(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  paint(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

type Keep = <T extends { dispose(): void }>(x: T) => T;

/** A low-poly car along +X (4.4 m long, 2 m wide), its number on the roof and both sides. */
function buildCar(look: CarLook, ghost: boolean, keep: Keep): THREE.Group {
  const group = new THREE.Group();
  const transparent = ghost ? { transparent: true, opacity: GHOST_OPACITY, depthWrite: false } : {};
  const mat = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) =>
    keep(new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.15, ...transparent, ...extra }));
  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(keep(new THREE.BoxGeometry(w, h, d)), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = !ghost;
    group.add(mesh);
    return mesh;
  };
  const body = mat(look.body);
  box(4.4, 0.5, 2.0, body, 0, 0.45, 0);
  box(1.2, 0.3, 1.7, body, 1.8, 0.35, 0); // nose
  box(4.4, 0.06, 0.36, mat(look.stripe), 0, 0.72, 0);
  box(1.9, 0.48, 1.5, mat("#1e293b", { roughness: 0.2 }), -0.25, 0.94, 0);
  box(0.36, 0.08, 2.1, body, -2.1, 1.12, 0); // rear wing
  box(0.12, 0.42, 0.12, mat("#1f2937"), -2.05, 0.86, 0.6);
  box(0.12, 0.42, 0.12, mat("#1f2937"), -2.05, 0.86, -0.6);
  const wheelGeo = keep(new THREE.CylinderGeometry(0.38, 0.38, 0.34, 14));
  const wheelMat = mat("#111111", { roughness: 0.8 });
  for (const [x, z] of [
    [1.35, 1.0],
    [1.35, -1.0],
    [-1.35, 1.0],
    [-1.35, -1.0],
  ]) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.rotation.x = Math.PI / 2;
    w.position.set(x, 0.38, z);
    w.castShadow = !ghost;
    group.add(w);
  }
  const numberTex = keep(canvasTexture(128, 128, (g) => paintNumber(g, 128, look)));
  const numberMat = keep(new THREE.MeshBasicMaterial({ map: numberTex, ...transparent }));
  const roof = new THREE.Mesh(keep(new THREE.PlaneGeometry(1.1, 1.1)), numberMat);
  roof.rotation.x = -Math.PI / 2;
  roof.rotation.z = -Math.PI / 2; // read from behind the car
  roof.position.set(-0.25, 1.185, 0);
  group.add(roof);
  for (const side of [1, -1]) {
    const plate = new THREE.Mesh(keep(new THREE.PlaneGeometry(0.85, 0.85)), numberMat);
    plate.position.set(0.1, 0.5, side * 1.005);
    if (side < 0) plate.rotation.y = Math.PI;
    group.add(plate);
  }
  if (ghost) group.traverse((o) => (o.renderOrder = 2));
  return group;
}

export function createThreeRenderer(host: HTMLElement, setup: RendererSetup, onFail: () => void): RacingRenderer {
  const lowStart = degraded || weakDevice();
  const renderer = new THREE.WebGLRenderer({ antialias: !lowStart, powerPreference: "high-performance" });
  renderer.setPixelRatio(lowStart ? 1 : Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.shadowMap.enabled = !lowStart;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const el = renderer.domElement;
  el.style.display = "block";
  el.style.width = "100%";
  el.style.height = "100%";
  el.setAttribute("aria-hidden", "true");
  host.prepend(el);
  const lost = (e: Event) => {
    e.preventDefault();
    onFail();
  };
  el.addEventListener("webglcontextlost", lost);

  const disposables: { dispose(): void }[] = [];
  const keep: Keep = (x) => (disposables.push(x), x);
  const scene = new THREE.Scene();
  scene.background = keep(
    canvasTexture(4, 256, (g) => {
      const grad = g.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, RACING_COLORS.skyTop);
      grad.addColorStop(1, RACING_COLORS.skyBottom);
      g.fillStyle = grad;
      g.fillRect(0, 0, 4, 256);
    }),
  );
  scene.fog = new THREE.Fog(RACING_COLORS.skyBottom, 140, 420);
  // A near plane of 0.5 m (the camera never comes closer to anything) keeps depth precision for the thin road layers on
  // 16-bit depth buffers (some phones, SwiftShader), where 0.1 made the grass show through the road.
  const camera = new THREE.PerspectiveCamera(62, 16 / 10, 0.5, 900);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a5a2a, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.castShadow = !lowStart;
  sun.shadow.mapSize.set(1024, 1024);
  const sc = sun.shadow.camera as THREE.OrthographicCamera;
  sc.left = -30;
  sc.right = 30;
  sc.top = 30;
  sc.bottom = -30;
  sc.near = 1;
  sc.far = 120;
  scene.add(sun);
  scene.add(sun.target);

  const { track } = setup;
  const pts = centreLine(track);
  const normals = pointNormals(track);
  const w = widthsOf(track);
  const n = pts.length;
  const at = (i: number, off: number, y: number) => new THREE.Vector3(pts[i % n].x + normals[i % n].x * off, y, pts[i % n].y + normals[i % n].y * off);

  // Ground.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const grassTex = keep(
    canvasTexture(64, 64, (g) => {
      g.fillStyle = RACING_COLORS.grass;
      g.fillRect(0, 0, 64, 64);
      g.fillStyle = RACING_COLORS.grassDark;
      g.fillRect(0, 0, 64, 32);
    }),
  );
  grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping;
  const gw = maxX - minX + 600;
  const gh = maxY - minY + 600;
  grassTex.repeat.set(gw / 16, gh / 16);
  const ground = new THREE.Mesh(keep(new THREE.PlaneGeometry(gw, gh)), keep(new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1, polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 4 })));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((minX + maxX) / 2, 0, (minY + maxY) / 2);
  ground.receiveShadow = true;
  scene.add(ground);

  /** A ribbon of quads between two lateral offsets, one quad per segment, coloured per segment. */
  const ribbon = (from: number, to: number, y: number, colorOf: (i: number) => string, yTop?: number) => {
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const a1 = at(i, from, y);
      const b1 = at(i, to, yTop ?? y);
      const a2 = at(i + 1, from, y);
      const b2 = at(i + 1, to, yTop ?? y);
      for (const v of [a1, b1, a2, b1, b2, a2]) pos.push(v.x, v.y, v.z);
      c.set(colorOf(i));
      for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
    }
    const geo = keep(new THREE.BufferGeometry());
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide })));
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  ribbon(-w.road, w.road, 0.06, () => RACING_COLORS.road);
  ribbon(-0.12, 0.12, 0.1, (i) => (i % 3 === 0 ? RACING_COLORS.roadLine : RACING_COLORS.road));
  const kerb = (i: number) => (i % 2 === 0 ? RACING_COLORS.kerbRed : RACING_COLORS.kerbWhite);
  ribbon(w.road, w.kerb, 0.08, kerb);
  ribbon(-w.kerb, -w.road, 0.08, kerb);
  // Barriers: a low wall with a blue band on top, on both sides.
  for (const side of [1, -1]) {
    ribbon(side * w.barrier, side * w.barrier, 0, () => RACING_COLORS.barrier, 0.75).castShadow = !lowStart;
    ribbon(side * w.barrier, side * w.barrier, 0.75, () => RACING_COLORS.barrierStripe, 0.95);
  }

  // Finish line and gantry.
  const checker = keep(
    canvasTexture(128, 32, (g) => {
      for (let x = 0; x < 16; x++)
        for (let y = 0; y < 4; y++) {
          g.fillStyle = (x + y) % 2 === 0 ? RACING_COLORS.finish : RACING_COLORS.checker;
          g.fillRect(x * 8, y * 8, 8, 8);
        }
    }),
  );
  checker.magFilter = THREE.NearestFilter;
  const finish = new THREE.Mesh(keep(new THREE.PlaneGeometry(2 * w.road, 2)), keep(new THREE.MeshBasicMaterial({ map: checker })));
  finish.rotation.x = -Math.PI / 2;
  const h0 = Math.atan2(track.dy[0], track.dx[0]);
  finish.rotation.z = -h0 - Math.PI / 2;
  finish.position.set(pts[0].x, 0.12, pts[0].y);
  scene.add(finish);
  const gantryMat = keep(new THREE.MeshStandardMaterial({ color: "#e5e7eb", roughness: 0.6 }));
  for (const side of [1, -1]) {
    const post = new THREE.Mesh(keep(new THREE.BoxGeometry(0.4, 6, 0.4)), gantryMat);
    post.position.copy(at(0, side * (w.kerb + 0.8), 3));
    post.castShadow = !lowStart;
    scene.add(post);
  }
  const banner = new THREE.Mesh(keep(new THREE.BoxGeometry(2 * w.kerb + 2, 1.1, 0.3)), keep(new THREE.MeshStandardMaterial({ map: checker })));
  banner.position.copy(at(0, 0, 6.2));
  banner.rotation.y = -h0 + Math.PI / 2;
  scene.add(banner);

  // Grandstands along the main straight (left of the car leaving the line), crowd painted on.
  const crowdTex = keep(
    canvasTexture(256, 64, (g) => {
      const r = seededRandom(7);
      g.fillStyle = RACING_COLORS.stand;
      g.fillRect(0, 0, 256, 64);
      for (let i = 0; i < 700; i++) {
        g.fillStyle = RACING_COLORS.crowd[Math.floor(r() * RACING_COLORS.crowd.length)];
        g.fillRect(Math.floor(r() * 256), Math.floor(r() * 64), 3, 3);
      }
    }),
  );
  const standMat = keep(new THREE.MeshStandardMaterial({ map: crowdTex, roughness: 0.9 }));
  const roofMat = keep(new THREE.MeshStandardMaterial({ color: RACING_COLORS.standRoof, roughness: 0.7 }));
  for (const seg of [Math.floor(n * 0.02), Math.floor(n * 0.08)]) {
    const centre = at(seg, -(w.barrier + 7), 0);
    const hd = Math.atan2(track.dy[seg], track.dx[seg]);
    for (let step = 0; step < 3; step++) {
      const tier = new THREE.Mesh(keep(new THREE.BoxGeometry(24, 1.6, 2.4)), standMat);
      tier.position.set(centre.x - normals[seg].x * step * 2.2, 0.8 + step * 1.6, centre.z - normals[seg].y * step * 2.2);
      tier.rotation.y = -hd;
      tier.castShadow = !lowStart;
      scene.add(tier);
    }
    const roof = new THREE.Mesh(keep(new THREE.BoxGeometry(25, 0.3, 8)), roofMat);
    roof.position.set(centre.x - normals[seg].x * 2.2, 6.4, centre.z - normals[seg].y * 2.2);
    roof.rotation.y = -hd;
    scene.add(roof);
  }

  // Trees: seeded spots beside the track, kept clear of every part of it.
  const treeSpots: THREE.Vector3[] = [];
  const r = seededRandom(1234 + n);
  const clear = (x: number, z: number) => {
    for (const p of pts) if ((p.x - x) ** 2 + (p.y - z) ** 2 < (w.barrier + 5) ** 2) return false;
    return true;
  };
  for (let i = 0; i < n && treeSpots.length < 160; i += 3) {
    const side = r() < 0.5 ? 1 : -1;
    const off = side * (w.barrier + 7 + r() * 26);
    const v = at(i, off, 0);
    if (clear(v.x, v.z)) treeSpots.push(v);
  }
  const trunkGeo = keep(new THREE.CylinderGeometry(0.25, 0.35, 2, 6));
  const leafGeo = keep(new THREE.ConeGeometry(2.1, 5.2, 7));
  const trunks = new THREE.InstancedMesh(trunkGeo, keep(new THREE.MeshStandardMaterial({ color: RACING_COLORS.trunk })), treeSpots.length);
  const leaves = new THREE.InstancedMesh(leafGeo, keep(new THREE.MeshStandardMaterial({ color: RACING_COLORS.leaves[1], roughness: 0.9 })), treeSpots.length);
  const m = new THREE.Matrix4();
  const leafColor = new THREE.Color();
  treeSpots.forEach((v, i) => {
    const s = 0.8 + ((i * 37) % 10) / 20;
    m.makeScale(s, s, s).setPosition(v.x, 1 * s, v.z);
    trunks.setMatrixAt(i, m);
    m.makeScale(s, s, s).setPosition(v.x, 4.4 * s, v.z);
    leaves.setMatrixAt(i, m);
    leaves.setColorAt(i, leafColor.set(RACING_COLORS.leaves[i % RACING_COLORS.leaves.length]));
  });
  trunks.castShadow = leaves.castShadow = !lowStart;
  scene.add(trunks, leaves);

  // Cars.
  const car = buildCar(setup.car, false, keep);
  scene.add(car);
  const ghostCar = setup.ghost ? buildCar(setup.ghost, true, keep) : null;
  if (ghostCar) scene.add(ghostCar);

  // Dust puffs on the grass (never under reduced motion).
  const DUST = 36;
  const dustPos = new Float32Array(DUST * 3);
  const dustVel = new Float32Array(DUST * 3);
  const dustLife = new Float32Array(DUST);
  const dustGeo = keep(new THREE.BufferGeometry());
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
  const puff = keep(
    canvasTexture(32, 32, (g) => {
      const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      grad.addColorStop(0, "rgba(200,180,140,0.9)");
      grad.addColorStop(1, "rgba(200,180,140,0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, 32, 32);
    }),
  );
  const dust = new THREE.Points(dustGeo, keep(new THREE.PointsMaterial({ map: puff, size: 0.9, transparent: true, opacity: 0.55, depthWrite: false })));
  dust.frustumCulled = false;
  scene.add(dust);
  let dustNext = 0;

  let width = 0;
  let height = 0;
  const resize = () => {
    width = host.clientWidth || 360;
    height = host.clientHeight || 225;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  resize();

  const camPos = new THREE.Vector3();
  const camLook = new THREE.Vector3();
  let camReady = false;
  let shake = 0;
  let lastAt = 0;
  let slowFrames = 0;
  let frames = 0;

  const draw = (frame: RaceFrame) => {
    const now = performance.now();
    const dt = lastAt ? Math.min(0.1, (now - lastAt) / 1000) : 1 / 60;
    lastAt = now;
    // Quality only: frames coming slower than ~22 fps for a while drop the pixel ratio and shadows for the session.
    frames++;
    if (dt > 0.045) slowFrames++;
    if (frames % 90 === 0) {
      if (!degraded && slowFrames > 30) {
        degraded = true;
        renderer.setPixelRatio(1);
        // Shadows off by switching the light's shadow off (three recompiles the materials for it); flipping
        // renderer.shadowMap.enabled mid-session leaves materials compiled for a shadow map that is no longer drawn.
        sun.castShadow = false;
        scene.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
          for (const mat of Array.isArray(m) ? m : m ? [m] : []) mat.needsUpdate = true;
        });
        resize();
      }
      slowFrames = 0;
    }

    const p = frame.player;
    car.position.set(p.x, 0, p.y);
    car.rotation.y = -p.heading;
    if (ghostCar && frame.ghost) {
      ghostCar.visible = true;
      ghostCar.position.set(frame.ghost.x, 0.01, frame.ghost.y);
      ghostCar.rotation.y = -frame.ghost.heading;
    } else if (ghostCar) ghostCar.visible = false;

    // Chase camera: behind and above, pulled back a little with speed, eased (cosmetic).
    const fx = Math.cos(p.heading);
    const fz = Math.sin(p.heading);
    const back = 8 + frame.speed * 0.06;
    const wantPos = new THREE.Vector3(p.x - fx * back, 3.4 + frame.speed * 0.02, p.y - fz * back);
    const wantLook = new THREE.Vector3(p.x + fx * 7, 1.1, p.y + fz * 7);
    const k = camReady ? 1 - Math.exp(-dt * 7) : 1;
    camPos.lerp(wantPos, k);
    camLook.lerp(wantLook, k);
    camReady = true;
    camera.position.copy(camPos);
    if (!setup.reducedMotion) {
      if (frame.bump) shake = 0.35;
      if (shake > 0.001) {
        camera.position.x += (Math.random() - 0.5) * shake;
        camera.position.y += (Math.random() - 0.5) * shake;
        shake *= Math.exp(-dt * 10);
      }
    }
    camera.lookAt(camLook);
    sun.position.set(p.x - 30, 60, p.y + 20);
    sun.target.position.set(p.x, 0, p.y);

    // Dust.
    if (!setup.reducedMotion && frame.onGrass && frame.speed > 3) {
      for (let k2 = 0; k2 < 2; k2++) {
        const i = dustNext++ % DUST;
        dustPos[i * 3] = p.x - fx * 2.2 + (Math.random() - 0.5) * 1.6;
        dustPos[i * 3 + 1] = 0.3;
        dustPos[i * 3 + 2] = p.y - fz * 2.2 + (Math.random() - 0.5) * 1.6;
        dustVel[i * 3] = -fx * 2 + (Math.random() - 0.5);
        dustVel[i * 3 + 1] = 1.2 + Math.random();
        dustVel[i * 3 + 2] = -fz * 2 + (Math.random() - 0.5);
        dustLife[i] = 0.8;
      }
    }
    for (let i = 0; i < DUST; i++) {
      if (dustLife[i] <= 0) {
        dustPos[i * 3 + 1] = -10;
        continue;
      }
      dustLife[i] -= dt;
      for (let a = 0; a < 3; a++) dustPos[i * 3 + a] += dustVel[i * 3 + a] * dt;
    }
    dustGeo.attributes.position.needsUpdate = true;

    renderer.render(scene, camera);
  };

  return {
    kind: "3d",
    draw,
    resize,
    dispose() {
      el.removeEventListener("webglcontextlost", lost);
      for (const d of disposables) d.dispose();
      trunks.dispose();
      leaves.dispose();
      renderer.dispose();
      el.remove();
    },
  };
}
