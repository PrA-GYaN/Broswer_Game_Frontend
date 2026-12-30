/**
 * The shared map data as triangles (F8-T02, F10-T01). Needs no graphics card, so tests can
 * check it. What stops players and bullets is drawn exactly where it is. scenery.ts adds the
 * details, which stay flat against it or out of reach.
 */
import type { Map3d, MapSolid, Vec3 } from "@pragyan0000/arena-game-core";
import { BoxGeometry, BufferAttribute, Color, type BufferGeometry } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { MapLook } from "./mapLooks.js";
import { decorate } from "./scenery.js";

/** What a surface looks like. Each is one material, and one draw. */
export const SURFACES = ["paving", "plaster", "stone", "wood", "metal", "roof", "trim"] as const;
export type Surface = (typeof SURFACES)[number];

/** One tile of the pattern of each surface, in world units. 50 are a metre. */
const TILES: Readonly<Record<Surface, number>> = { paving: 150, plaster: 170, stone: 130, wood: 90, metal: 110, roof: 120, trim: 100 };

/** Collects the parts of a map, by surface. */
export class Parts {
  readonly #parts = new Map<Surface, BufferGeometry[]>();

  /** Takes `geometry`, with its pattern laid out in world units. */
  add(surface: Surface, color: number, geometry: BufferGeometry): void {
    const uv = geometry.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / TILES[surface], uv.getY(i) / TILES[surface]);
    const parts = this.#parts.get(surface) ?? [];
    parts.push(painted(geometry, color));
    this.#parts.set(surface, parts);
  }
  box(surface: Surface, color: number, min: Vec3, max: Vec3): void {
    this.add(surface, color, solidGeometry({ kind: "wall", min, max }));
  }

  /** One geometry for each surface, with the colours in it. */
  merged(): Map<Surface, BufferGeometry> {
    const merged = new Map<Surface, BufferGeometry>();
    for (const surface of SURFACES) {
      const parts = this.#parts.get(surface);
      if (!parts) continue;
      merged.set(surface, mergeGeometries(parts));
      for (const part of parts) part.dispose();
    }
    return merged;
  }
}

/** The whole map, in as many draws as it has surfaces (F10-T09). */
export function mapGeometries(map: Map3d, look: MapLook): Map<Surface, BufferGeometry> {
  const parts = new Parts();
  decorate(map, look, parts);
  return parts.merged();
}

function painted(geometry: BufferGeometry, color: number): BufferGeometry {
  const { r, g, b } = new Color(color);
  const colors = new Float32Array(geometry.getAttribute("position").count * 3);
  for (let i = 0; i < colors.length; i += 3) colors.set([r, g, b], i);
  return geometry.setAttribute("color", new BufferAttribute(colors, 3));
}

export function solidGeometry(solid: MapSolid): BufferGeometry {
  const { min, max } = solid;
  const geometry = new BoxGeometry(max.x - min.x, max.y - min.y, max.z - min.z);
  geometry.translate((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2);
  const position = geometry.getAttribute("position");
  if (solid.kind === "ramp") {
    // A ramp is a box whose top edge on the low side is pushed down to the ground.
    const alongX = solid.rises.endsWith("x");
    const low = solid.rises.startsWith("+") ? min : max;
    const middle = { x: (min.x + max.x) / 2, z: (min.z + max.z) / 2 };
    for (let i = 0; i < position.count; i++) {
      const isLow = alongX ? position.getX(i) < middle.x === low.x < middle.x : position.getZ(i) < middle.z === low.z < middle.z;
      if (isLow) position.setY(i, min.y);
    }
    geometry.computeVertexNormals();
  }
  // The pattern is laid out on the map, not on the solid: it has the same size everywhere.
  const normal = geometry.getAttribute("normal");
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const [nx, ny, nz] = [Math.abs(normal.getX(i)), Math.abs(normal.getY(i)), Math.abs(normal.getZ(i))];
    if (ny >= nx && ny >= nz) uv.setXY(i, x, z);
    else if (nx >= nz) uv.setXY(i, z, y);
    else uv.setXY(i, x, y);
  }
  return geometry;
}
