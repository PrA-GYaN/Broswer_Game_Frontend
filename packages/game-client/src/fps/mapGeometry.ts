/** The shared map data as triangles (F8-T02). Needs no graphics card, so tests can check it. */
import type { Map3d, MapSolid } from "@pragyan0000/arena-game-core";
import { BoxGeometry, type BufferGeometry } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/** One tile of the pattern on every surface, in world units: 2 metres. */
export const TILE = 100;

/** One geometry for each kind of solid, so that the whole map takes a handful of draw calls. */
export function mapGeometries(map: Map3d): Map<MapSolid["kind"], BufferGeometry> {
  const merged = new Map<MapSolid["kind"], BufferGeometry>();
  for (const kind of new Set(map.solids.map((solid) => solid.kind))) {
    const parts = map.solids.filter((solid) => solid.kind === kind).map(solidGeometry);
    merged.set(kind, mergeGeometries(parts));
    for (const part of parts) part.dispose();
  }
  return merged;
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
    if (ny >= nx && ny >= nz) uv.setXY(i, x / TILE, z / TILE);
    else if (nx >= nz) uv.setXY(i, z / TILE, y / TILE);
    else uv.setXY(i, x / TILE, y / TILE);
  }
  return geometry;
}
