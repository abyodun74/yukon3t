// Where the Bowling 3D camera stands and looks while a throw plays (Games hub Phase 10), as pure maths, so a test can
// project the ball and the pin deck through the same camera for every recorded frame and prove the ball is never out of
// frame, behind the camera or tiny. Cosmetic only. bowling-three.ts uses followCamera() verbatim.
//
// World units are metres: x across the lane (+ to the bowler's right), z = -(distance down the lane), y up.

import { BALL_R, LANE_LENGTH, PIN_SPOTS } from "@/lib/games/bowling/physics";

const M = 1 / 1000;
/** The play camera (bowling-three.ts creates it with these). */
export const CAMERA_FOV = 38;
export const STAGE_ASPECT = 16 / 10;

export type Vec3 = { x: number; y: number; z: number };
export type CameraPose = { pos: Vec3; look: Vec3 };

/**
 * Follow the ball from 3.2 m behind it, looking 5 m ahead of the camera (so the ball sits in the lower half of the
 * picture instead of falling off its bottom edge, which the earlier fixed look-at at the deck did), then hold 4.2 m
 * short of the head pin, looking at the pin deck.
 */
export function followCamera(bx: number, by: number): CameraPose {
  const camZ = Math.max(-by * M + 3.2, -LANE_LENGTH * M + 4.2);
  return {
    pos: { x: bx * M * 0.5, y: 1.1 + 0.45 * Math.max(0, (camZ + 10) / 13), z: camZ },
    look: { x: 0, y: 0.1, z: Math.max(camZ - 5, -LANE_LENGTH * M - 0.2) },
  };
}

/**
 * The fixed camera for reduced motion (prefers-reduced-motion, which Samsung's "Remove animations" turns on in the
 * WebView): it never moves, zooms or shakes. It stands 1.8 m behind the foul line, 1.1 m up, tilted down so the whole lane
 * is in frame from the ball's release to the pins and the pit. A narrow stage widens its vertical field of view so the
 * ball at the start still fits across the width (it is then smaller at the far end, where bowling-three.ts draws a ring).
 */
export function staticCamera(aspect = STAGE_ASPECT): CameraPose & { fov: number } {
  const tanH = Math.tan((CAMERA_FOV * Math.PI) / 360);
  const fov = aspect >= 0.75 ? CAMERA_FOV : (2 * Math.atan((tanH * 0.75) / aspect) * 180) / Math.PI;
  return { pos: { x: 0, y: 1.1, z: 1.8 }, look: { x: 0, y: 0.1, z: -1.7 }, fov };
}

/** The ball's centre in the world. */
export function ballWorld(bx: number, by: number): Vec3 {
  return { x: bx * M, y: BALL_R * M, z: -by * M };
}

export type Projection = { ndcX: number; ndcY: number; depth: number; /** Share of the viewport's height a sphere of `radius` covers. */ heightShare: (radius: number) => number };

/** Perspective projection of a world point (null when it is behind the camera). */
export function project(pose: CameraPose, p: Vec3, fovDeg = CAMERA_FOV, aspect = STAGE_ASPECT): Projection | null {
  const f = norm(sub(pose.look, pose.pos));
  const right = norm(cross(f, { x: 0, y: 1, z: 0 }));
  const up = cross(right, f);
  const v = sub(p, pose.pos);
  const depth = dot(v, f);
  if (depth <= 0.05) return null;
  const tanHalf = Math.tan((fovDeg * Math.PI) / 360);
  return {
    ndcX: dot(v, right) / (depth * tanHalf * aspect),
    ndcY: dot(v, up) / (depth * tanHalf),
    depth,
    heightShare: (radius) => (2 * radius) / (depth * 2 * tanHalf),
  };
}

/** The standing pins' tops and feet, for the "pin deck is in frame" check. */
export function pinPoints(): Vec3[] {
  return PIN_SPOTS.flatMap((s) => [
    { x: s.x * M, y: 0, z: -s.y * M },
    { x: s.x * M, y: 0.38, z: -s.y * M },
  ]);
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}
function dot(a: Vec3, b: Vec3) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}
function norm(a: Vec3): Vec3 {
  const l = Math.sqrt(dot(a, a)) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}
