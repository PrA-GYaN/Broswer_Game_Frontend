import type { Vec3 } from "@pragyan0000/arena-game-core";
import { lerp } from "../netcode/SnapshotBuffer.js";
import type { Look } from "./look.js";

export const ZERO: Vec3 = { x: 0, y: 0, z: 0 };
export const plus = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const minus = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const times = (a: Vec3, by: number): Vec3 => ({ x: a.x * by, y: a.y * by, z: a.z * by });
export const lengthOf = ({ x, y, z }: Vec3): number => Math.hypot(x, y, z);
export const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) });

/** One unit in the direction of a look. */
export function directionOf({ yaw, pitch }: Look): Vec3 {
  const level = Math.cos(pitch);
  return { x: Math.cos(yaw) * level, y: Math.sin(pitch), z: Math.sin(yaw) * level };
}
