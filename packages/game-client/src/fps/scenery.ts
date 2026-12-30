/**
 * Turns the plain boxes of a map into houses, battlements, crates and containers.
 *
 * What a player sees must be what stops a bullet. So every solid keeps its exact outline, and
 * whatever is added is either flat against it, up to PROUD units, or above everything that a
 * player can reach.
 */
import { materialOf, type Map3d, type MapSolid, type Vec3 } from "@pragyan0000/arena-game-core";
import { BufferGeometry, ConeGeometry, CylinderGeometry, Float32BufferAttribute } from "three";
import type { MapLook } from "./mapLooks.js";
import { solidGeometry, type Parts, type Surface } from "./mapGeometry.js";

/** How far anything may stick out of a solid where players are. */
export const PROUD = 3;
/** Nobody gets their head this high: the highest place to stand is at 120, and a jump there ends below. */
export const OUT_OF_REACH = 236;

const STONE = 0xf2dfbf;
const PALE_STONE = 0xfff0d6;
const GLASS = 0x2a3b47;
const IRON = 0x34393e;
const STEEL = 0x747f88;
/** The stone foot of a house. */
const FOOT = 46;

/** One upright side of a box, seen from the front: `u` goes along it, and `out` towards the viewer. */
interface Side {
  readonly length: number;
  readonly at: (u: number, y: number, out: number) => Vec3;
}
function sidesOf({ min, max }: Pick<MapSolid, "min" | "max">): readonly Side[] {
  return [
    { length: max.x - min.x, at: (u, y, out) => ({ x: min.x + u, y, z: max.z + out }) },
    { length: max.x - min.x, at: (u, y, out) => ({ x: max.x - u, y, z: min.z - out }) },
    { length: max.z - min.z, at: (u, y, out) => ({ x: max.x + out, y, z: max.z - u }) },
    { length: max.z - min.z, at: (u, y, out) => ({ x: min.x - out, y, z: min.z + u }) },
  ];
}

/** Lamps are models of their own, so they are only named here. */
export interface LampPlace extends Vec3 {
  /** Which way it looks. */
  readonly yaw: number;
}

export function decorate(map: Map3d, look: MapLook, parts: Parts): void {
  for (const solid of map.solids) {
    const color = look.colorOf(solid);
    const material = materialOf(solid);
    const { kind, min, max } = solid;
    const height = max.y - min.y;
    if (kind === "floor") parts.add("paving", color, solidGeometry(solid));
    else if (kind === "crate") crate(solid, color, parts);
    else if (kind === "ramp") ramp(solid, color, look, parts);
    else if (material === "metal") container(solid, color, parts);
    else if (material === "wood") fence(solid, color, parts);
    else if (kind === "platform") platform(solid, color, look, parts);
    else if (look.style === "yard") concrete(solid, color, look, parts);
    else if (height < 200) lowWall(solid, parts);
    else if (Math.max(max.x - min.x, max.z - min.z) <= 80) pillar(solid, parts);
    else if (Math.min(max.x - min.x, max.z - min.z) <= 60) battlement(solid, parts);
    else house(map, solid, color, look, parts);
  }
  if (look.style === "town") towers(map, parts);
  else masts(map, look, parts);
}

/** Between two corners given in any order. */
function slab(parts: Parts, surface: Surface, color: number, a: Vec3, b: Vec3): void {
  parts.box(surface, color, { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), z: Math.min(a.z, b.z) }, { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), z: Math.max(a.z, b.z) });
}
/** A box around the solid, wider by `out`. */
function band(parts: Parts, surface: Surface, color: number, { min, max }: Pick<MapSolid, "min" | "max">, bottom: number, top: number, out: number): void {
  parts.box(surface, color, { x: min.x - out, y: bottom, z: min.z - out }, { x: max.x + out, y: top, z: max.z + out });
}

/** Whether a player could stand in front of here and see it. */
function isSeen({ width, depth, solids }: Map3d, { x, y, z }: Vec3): boolean {
  if (x < 0 || z < 0 || x > width || z > depth) return false;
  return !solids.some(({ min, max }) => x > min.x && x < max.x && z > min.z && z < max.z && y > min.y && y < max.y);
}

function house(map: Map3d, solid: MapSolid, color: number, look: MapLook, parts: Parts): void {
  const { min, max } = solid;
  parts.box("stone", STONE, min, { ...max, y: FOOT });
  parts.box("plaster", color, { ...min, y: FOOT }, max);
  band(parts, "stone", PALE_STONE, solid, FOOT - 3, FOOT + 3, 2);
  // The cornice, in two steps, under the eaves.
  band(parts, "stone", PALE_STONE, solid, max.y - 20, max.y - 12, 5);
  band(parts, "stone", PALE_STONE, solid, max.y - 12, max.y, 10);
  hipRoof(solid, parts);
  const paint = look.accentOf(solid);
  for (const side of sidesOf(solid)) {
    // Corner stones, long and short in turn.
    for (let y = FOOT + 3, i = 0; y < max.y - 24; y += 17, i++) {
      const wide = i % 2 === 0 ? 20 : 13;
      for (const [from, to] of [
        [0, wide],
        [side.length - wide, side.length],
      ] as const) slab(parts, "stone", PALE_STONE, side.at(from, y + 0.6, -1), side.at(to, y + 16.4, 1.4));
    }
    const count = Math.floor((side.length - 60) / 125);
    for (let i = 0; i < count; i++) {
      const u = (side.length * (i + 0.5)) / count;
      // All of it, and not only its middle.
      if ([-46, 0, 46].every((du) => isSeen(map, side.at(u + du, 150, 14)))) window(side, u, paint, parts);
    }
  }
}

/** With its shutters open against the wall. */
function window(side: Side, u: number, paint: number, parts: Parts): void {
  const [bottom, top, half] = [112, 184, 19];
  const put = (surface: Surface, color: number, u0: number, u1: number, y0: number, y1: number, out: number) => slab(parts, surface, color, side.at(u + u0, y0, -1), side.at(u + u1, y1, out));
  put("trim", GLASS, -half, half, bottom, top, 0.5);
  for (const edge of [-1, 1]) put("stone", PALE_STONE, edge * half, edge * (half + 5), bottom, top, 2.4);
  put("stone", PALE_STONE, -half - 8, half + 8, top, top + 8, 2.8);
  put("stone", PALE_STONE, -half - 9, half + 9, bottom - 6, bottom, PROUD);
  const FRAME = 0xd9cdb8;
  put("trim", FRAME, -1.2, 1.2, bottom, top, 1.3);
  for (const y of [bottom + 24, bottom + 48]) put("trim", FRAME, -half, half, y - 1, y + 1, 1.2);
  for (const edge of [-1, 1]) {
    const [near, far] = [edge * (half + 6), edge * (half + 24)];
    put("trim", paint, near, far, bottom, top, 1.2);
    for (const y of [bottom, (bottom + top) / 2 - 2, top - 5]) put("trim", paint, near, far, y, y + 5, 2.4);
    for (const at of [near, far - edge * 3]) put("trim", paint, at, at + edge * 3, bottom, top, 2.4);
    for (let y = bottom + 8; y < top - 6; y += 5) if (Math.abs(y - (bottom + top) / 2) > 4) put("trim", paint, near, far, y, y + 2, 1.9);
  }
}

/** Four slopes over the walls, with eaves. Both are far above everybody. */
function hipRoof({ min, max }: MapSolid, parts: Parts): void {
  const out = 16;
  const [x0, x1, z0, z1, y] = [min.x - out, max.x + out, min.z - out, max.z + out, max.y];
  const half = Math.min(x1 - x0, z1 - z0) / 2;
  const rise = Math.min(105, half * 0.5);
  const alongX = x1 - x0 >= z1 - z0;
  const middle = { x: (x0 + x1) / 2, z: (z0 + z1) / 2 };
  const ridge: readonly [Vec3, Vec3] = alongX
    ? [{ x: x0 + half, y: y + rise, z: middle.z }, { x: x1 - half, y: y + rise, z: middle.z }]
    : [{ x: middle.x, y: y + rise, z: z0 + half }, { x: middle.x, y: y + rise, z: z1 - half }];
  const [nw, ne, se, sw] = [{ x: x0, y, z: z0 }, { x: x1, y, z: z0 }, { x: x1, y, z: z1 }, { x: x0, y, z: z1 }];
  const slopes: ReadonlyArray<readonly Vec3[]> = alongX
    ? [[sw, se, ridge[1], ridge[0]], [ne, nw, ridge[0], ridge[1]], [se, ne, ridge[1]], [nw, sw, ridge[0]]]
    : [[se, ne, ridge[0], ridge[1]], [nw, sw, ridge[1], ridge[0]], [ne, nw, ridge[0]], [sw, se, ridge[1]]];
  for (const slope of slopes) parts.add("roof", 0xffffff, polygon(slope));
  // The boards below the eaves, and their edge.
  parts.box("wood", 0x9a7a5c, { x: x0 + 1, y: y - 3, z: z0 + 1 }, { x: x1 - 1, y: y + 0.5, z: z1 - 1 });
  slab(parts, "roof", 0xd9b8a4, { ...ridge[0], y: y + rise - 4, x: ridge[0].x - 5, z: ridge[0].z - 5 }, { ...ridge[1], y: y + rise + 4, x: ridge[1].x + 5, z: ridge[1].z + 5 });
  const chimney = { x: middle.x + half * 0.35, z: middle.z + half * 0.4 };
  parts.box("stone", STONE, { x: chimney.x - 13, y, z: chimney.z - 13 }, { x: chimney.x + 13, y: y + rise + 26, z: chimney.z + 13 });
}

/** A flat, convex shape. Its pattern goes up from the first edge. */
function polygon(corners: readonly Vec3[]): BufferGeometry {
  const [a, b] = corners as [Vec3, Vec3];
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const along = { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
  const triangles = corners.slice(2).flatMap((corner, i) => [a, corners[i + 1]!, corner]);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(triangles.flatMap(({ x, y, z }) => [x, y, z]), 3));
  const uv = triangles.flatMap(({ x, y, z }) => {
    const u = (x - a.x) * along.x + (z - a.z) * along.z;
    return [u, Math.hypot(x - a.x - u * along.x, y - a.y, z - a.z - u * along.z)];
  });
  geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  // Boxes have an index too, and only like can be merged with like.
  return geometry.setIndex(triangles.map((_, i) => i));
}

/** The outer walls, and the thin ones that divide a street. */
function battlement(solid: MapSolid, parts: Parts): void {
  const { min, max } = solid;
  parts.box("stone", STONE, min, max);
  band(parts, "stone", PALE_STONE, solid, 0, 12, 2);
  band(parts, "stone", PALE_STONE, solid, max.y - 14, max.y - 4, 5);
  const alongX = max.x - min.x > max.z - min.z;
  const [from, to] = alongX ? [min.x, max.x] : [min.z, max.z];
  const count = Math.max(2, Math.round((to - from) / 74));
  const step = (to - from) / count;
  for (let i = 0; i < count; i++) {
    const [a, b] = [from + step * (i + 0.22), from + step * (i + 0.78)];
    const [low, high] = alongX ? [{ x: a, z: min.z - 3 }, { x: b, z: max.z + 3 }] : [{ x: min.x - 3, z: a }, { x: max.x + 3, z: b }];
    parts.box("stone", STONE, { ...low, y: max.y - 4 }, { ...high, y: max.y + 34 });
    parts.box("stone", PALE_STONE, { x: low.x - 2, y: max.y + 34, z: low.z - 2 }, { x: high.x + 2, y: max.y + 40, z: high.z + 2 });
  }
}

function pillar(solid: MapSolid, parts: Parts): void {
  const { max } = solid;
  parts.box("stone", PALE_STONE, solid.min, max);
  for (const [bottom, top, out] of [
    [0, 10, PROUD],
    [10, 16, 1.5],
    [max.y - 40, max.y - 34, 2],
    [max.y - 22, max.y - 10, 5],
    [max.y - 10, max.y, 10],
  ] as const) band(parts, "stone", STONE, solid, bottom, top, out);
  const middle = { x: (solid.min.x + max.x) / 2, z: (solid.min.z + max.z) / 2 };
  const cap = new ConeGeometry(52, 46, 4, 1);
  cap.rotateY(Math.PI / 4).translate(middle.x, max.y + 23, middle.z);
  parts.add("roof", 0xffffff, laidOut(cap, 300, 60));
}

function lowWall(solid: MapSolid, parts: Parts): void {
  parts.box("stone", STONE, solid.min, solid.max);
  band(parts, "stone", PALE_STONE, solid, solid.max.y - 7, solid.max.y, 2);
  band(parts, "stone", PALE_STONE, solid, 0, 5, 1.5);
}

function platform(solid: MapSolid, color: number, look: MapLook, parts: Parts): void {
  const { min, max } = solid;
  const inner = { min: { ...min }, max: { ...max, y: max.y - 9 } };
  if (look.style === "yard") {
    parts.box("stone", color, inner.min, inner.max);
    parts.box("paving", color, { ...min, y: max.y - 9 }, max);
    band(parts, "trim", STEEL, { min: { x: min.x, y: 0, z: min.z }, max }, max.y - 9, max.y - 0.4, 1.5);
    stripe(solid, max.y - 7, max.y - 3, look.accentOf(solid), 2, parts);
    if (min.y <= 0) return;
    // Steel beams carry it, seen from below.
    const beams = Math.max(2, Math.round((max.x - min.x) / 60));
    for (let i = 0; i <= beams; i++) {
      const x = min.x + 4 + ((max.x - min.x - 8) * i) / beams;
      parts.box("trim", STEEL, { x: x - 4, y: min.y - 2.5, z: min.z }, { x: x + 4, y: min.y + 1, z: max.z });
    }
    return;
  }
  parts.box("stone", color, inner.min, inner.max);
  band(parts, "stone", PALE_STONE, solid, max.y - 9, max.y, 2.5);
  band(parts, "stone", PALE_STONE, solid, min.y, min.y + 6, 1.5);
  // The well: its water is behind a grating.
  if (Math.max(max.x - min.x, max.z - min.z) > 100) return;
  const rim = 16;
  parts.box("trim", 0x16262c, { x: min.x + rim, y: max.y - 1, z: min.z + rim }, { x: max.x - rim, y: max.y + 0.15, z: max.z - rim });
  for (let at = min.x + rim + 5; at < max.x - rim; at += 10) parts.box("trim", IRON, { x: at, y: max.y - 1, z: min.z + rim }, { x: at + 2, y: max.y + 0.5, z: max.z - rim });
}

function ramp(solid: MapSolid, color: number, look: MapLook, parts: Parts): void {
  parts.add(look.style === "yard" ? "paving" : "stone", color, solidGeometry(solid));
}

/** Planks in a frame. A high one is two on top of each other. */
function crate({ min, max }: MapSolid, color: number, parts: Parts): void {
  const levels = Math.max(1, Math.round((max.y - min.y) / 50));
  const height = (max.y - min.y) / levels;
  const DARK = 0xb98f66;
  for (let level = 0; level < levels; level++) {
    const [bottom, top] = [min.y + level * height, min.y + (level + 1) * height];
    const box = { min: { ...min, y: bottom }, max: { ...max, y: top } };
    const inset = 1.6;
    parts.box("wood", color, { x: min.x + inset, y: bottom, z: min.z + inset }, { x: max.x - inset, y: top - 1, z: max.z - inset });
    for (const side of sidesOf(box)) {
      const { length } = side;
      const put = (u0: number, u1: number, y0: number, y1: number, out: number) => slab(parts, "wood", DARK, side.at(u0, y0, -inset - 0.5), side.at(u1, y1, out));
      for (const y of [bottom, top - 7]) put(0, length, y, y + 7, 0);
      for (const u of [0, length - 7]) put(u, u + 7, bottom + 7, top - 7, 0);
      for (const u of [length / 2 - 3]) put(u, u + 6, bottom + 7, top - 7, -0.7);
      // Its iron corners.
      for (const u of [0, length - 9]) for (const y of [bottom, top - 9]) slab(parts, "trim", IRON, side.at(u, y, -1), side.at(u + 9, y + 9, 0.5));
    }
    for (const z of [min.z, max.z - 7]) parts.box("wood", DARK, { x: min.x, y: top - 3, z }, { x: max.x, y: top, z: z + 7 });
    for (const x of [min.x, max.x - 7]) parts.box("wood", DARK, { x, y: top - 3, z: min.z + 7 }, { x: x + 7, y: top, z: max.z - 7 });
  }
}

function container(solid: MapSolid, color: number, parts: Parts): void {
  const { min, max } = solid;
  const inset = 2;
  parts.box("metal", color, { x: min.x + inset, y: min.y, z: min.z + inset }, { x: max.x - inset, y: max.y - 1, z: max.z - inset });
  for (const side of sidesOf(solid)) {
    const put = (paint: number, u0: number, u1: number, y0: number, y1: number, out: number) => slab(parts, "trim", paint, side.at(u0, y0, -inset - 1), side.at(u1, y1, out));
    for (const [y0, y1] of [
      [min.y, min.y + 7],
      [max.y - 7, max.y],
    ] as const) put(color, 7, side.length - 7, y0, y1, 0);
    for (const u of [0, side.length - 7]) put(color, u, u + 7, min.y, max.y, 0);
    for (const u of [0, side.length - 9]) for (const y of [min.y, max.y - 7]) put(IRON, u, u + 9, y, y + 7, 0.6);
    // The doors at its ends, with their bars.
    if (side.length > 100) continue;
    put(IRON, side.length / 2 - 0.6, side.length / 2 + 0.6, min.y + 7, max.y - 7, 0.4);
    for (const u of [0.22, 0.4, 0.6, 0.78]) {
      put(0x8a9094, side.length * u - 1, side.length * u + 1, min.y + 4, max.y - 4, 1.2);
      put(0x8a9094, side.length * u - 1, side.length * u + 7, max.y * 0.42, max.y * 0.42 + 3, 2);
    }
  }
  for (const x of [min.x, max.x - 5]) parts.box("trim", color, { x, y: max.y - 4, z: min.z }, { x: x + 5, y: max.y, z: max.z });
  for (const z of [min.z, max.z - 5]) parts.box("trim", color, { x: min.x, y: max.y - 4, z }, { x: max.x, y: max.y, z: z + 5 });
}

/** A wall of boards between posts. */
function fence(solid: MapSolid, color: number, parts: Parts): void {
  const { min, max } = solid;
  const alongX = max.x - min.x > max.z - min.z;
  const [thinX, thinZ] = alongX ? [0, 2.5] : [2.5, 0];
  parts.box("wood", color, { x: min.x + thinX, y: min.y, z: min.z + thinZ }, { x: max.x - thinX, y: max.y - 1, z: max.z - thinZ });
  const [from, to] = alongX ? [min.x, max.x] : [min.z, max.z];
  const across = (a: number, b: number, y0: number, y1: number, tint: number) =>
    parts.box("wood", tint, alongX ? { x: a, y: y0, z: min.z } : { x: min.x, y: y0, z: a }, alongX ? { x: b, y: y1, z: max.z } : { x: max.x, y: y1, z: b });
  for (const at of [from, (from + to) / 2 - 5, to - 10]) across(at, at + 10, min.y, max.y, 0xa67c56);
  for (const y of [min.y + 14, max.y - 8]) across(from, to, y, y + 8, 0xb58a62);
}

/** Cast concrete with steel edges, for the training yard. */
function concrete(solid: MapSolid, color: number, look: MapLook, parts: Parts): void {
  const { min, max } = solid;
  parts.box("plaster", color, min, max);
  band(parts, "trim", STEEL, solid, max.y - 6, max.y, 1.5);
  band(parts, "stone", 0xffffff, solid, 0, 9, 1.5);
  if (max.y >= 140) stripe(solid, max.y - 26, max.y - 18, look.accentOf(solid), 0.8, parts);
  for (const side of sidesOf(solid)) {
    const joints = Math.floor(side.length / 100);
    for (let i = 1; i < joints; i++) {
      const u = (side.length * i) / joints;
      slab(parts, "trim", 0x4a4f53, side.at(u - 0.8, 9, -1), side.at(u + 0.8, max.y - 6, 0.25));
    }
    if (side.length < 60) for (const u of [0, side.length - 4]) slab(parts, "trim", STEEL, side.at(u, 9, -1), side.at(u + 4, max.y - 6, 1.2));
  }
}
function stripe(solid: MapSolid, bottom: number, top: number, color: number, out: number, parts: Parts): void {
  band(parts, "trim", color, solid, bottom, top, out);
}

/** Round towers behind the corners of the outer wall. */
function towers({ width, depth }: Map3d, parts: Parts): void {
  for (const [x, z, radius, height] of [
    [-150, -150, 130, 430],
    [width + 150, -150, 130, 430],
    [-150, depth + 150, 130, 430],
    [width + 150, depth + 150, 130, 430],
    [width * 0.36, -330, 170, 640],
    [width * 0.64, depth + 330, 170, 640],
  ] as const) {
    const around = 2 * Math.PI * radius;
    const put = (surface: Surface, color: number, r0: number, r1: number, y0: number, y1: number) =>
      parts.add(surface, color, laidOut(new CylinderGeometry(r1, r0, y1 - y0, 28, 1).translate(x, (y0 + y1) / 2, z), around, y1 - y0));
    put("stone", STONE, radius * 1.04, radius, 0, height);
    put("stone", PALE_STONE, radius + 4, radius + 14, height - 26, height);
    put("stone", STONE, radius + 14, radius + 14, height, height + 30);
    put("roof", 0xffffff, radius + 26, 1, height + 30, height + 30 + radius * 1.25);
  }
}

/** Light masts outside the yard. */
function masts({ width, depth }: Map3d, look: MapLook, parts: Parts): void {
  for (const [x, z] of [
    [-70, -70],
    [width / 2, -80],
    [width + 70, -70],
    [-70, depth + 70],
    [width / 2, depth + 80],
    [width + 70, depth + 70],
  ] as const) {
    parts.add("trim", STEEL, laidOut(new CylinderGeometry(5, 9, 470, 10, 1).translate(x, 235, z), 40, 470));
    const inwards = z < 0 ? 1 : -1;
    parts.box("trim", STEEL, { x: x - 60, y: 455, z: z - 4 }, { x: x + 60, y: 463, z: z + 4 });
    for (const dx of [-45, -15, 15, 45]) {
      parts.box("trim", IRON, { x: x + dx - 12, y: 463, z: z - 8 }, { x: x + dx + 12, y: 484, z: z + 8 });
      parts.box("trim", 0xffffff, { x: x + dx - 10, y: 465, z: z + inwards * 8 - 1 }, { x: x + dx + 10, y: 482, z: z + inwards * 8 + 1 });
    }
    parts.box("trim", look.accentOf({ kind: "wall", min: { x, y: 0, z }, max: { x, y: 0, z } }), { x: x - 10, y: 380, z: z - 10 }, { x: x + 10, y: 392, z: z + 10 });
  }
}

/** The pattern of Three.js' own shapes goes from 0 to 1. Here it is measured in units. */
function laidOut(geometry: BufferGeometry, width: number, height: number): BufferGeometry {
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * width, uv.getY(i) * height);
  return geometry;
}

/** High on the houses, between the windows. */
export function lampPlaces(map: Map3d, look: MapLook): LampPlace[] {
  if (look.style !== "town") return [];
  const houses = map.solids.filter((solid) => solid.kind === "wall" && materialOf(solid) === "stone" && solid.max.y >= 200 && Math.min(solid.max.x - solid.min.x, solid.max.z - solid.min.z) > 60);
  return houses.flatMap((solid) =>
    sidesOf(solid).flatMap((side) => {
      const count = Math.floor((side.length - 60) / 125);
      return Array.from({ length: Math.max(0, Math.floor(count / 2)) }, (_, i) => (side.length * (2 * i + 1)) / count).flatMap((u) => {
        if (![-20, 0, 20].every((du) => isSeen(map, side.at(u + du, 205, 12)))) return [];
        const [foot, front] = [side.at(u, 208, 0), side.at(u, 208, 1)];
        return [{ ...foot, yaw: Math.atan2(front.x - foot.x, front.z - foot.z) }];
      });
    }),
  );
}
