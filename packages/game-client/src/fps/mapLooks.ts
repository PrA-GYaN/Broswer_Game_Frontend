/** How each map looks (F10-T01): its materials, the colours that tint them, and its light. */
import { CITADEL, materialOf, type Map3d, type MapSolid } from "@pragyan0000/arena-game-core";
import type { MaterialName } from "./assets.js";
import type { Surface } from "./mapGeometry.js";

export interface MapLook {
  readonly sky: { readonly top: number; readonly horizon: number };
  readonly sun: number;
  /** A town has houses with roofs and windows, a yard has concrete and steel. */
  readonly style: "town" | "yard";
  /** Trim is only painted. */
  readonly materials: Readonly<Record<Exclude<Surface, "trim">, MaterialName>>;
  /** Of the painted parts: shutters, stripes and flags. */
  accentOf(solid: MapSolid): number;
  colorOf(solid: MapSolid): number;
}

/** One of these, and always the same one for the same solid. */
const oneOf = (colors: readonly number[], { min, max }: MapSolid): number => colors[Math.abs(Math.round(min.x * 7 + max.z * 3 + max.x)) % colors.length]!;

const ARENA_COLORS: Readonly<Record<MapSolid["kind"], number>> = { floor: 0xd9dde0, wall: 0xe4e6e8, platform: 0xc9d6dd, ramp: 0xf3e2c6, crate: 0xe3c7a0 };
const ARENA_LOOK: MapLook = {
  sky: { top: 0x3d7fc4, horizon: 0xcfe3f2 },
  sun: 0xfff1dc,
  style: "yard",
  materials: {
    paving: "concrete_pavement_02",
    plaster: "concrete_wall_008",
    stone: "concrete_floor_worn_001",
    wood: "brown_planks_09",
    metal: "container_side",
    roof: "container_side",
  },
  accentOf: ({ kind }) => (kind === "platform" || kind === "ramp" ? 0xf0a02c : 0x2f86b5),
  colorOf: ({ kind }) => ARENA_COLORS[kind],
};

const PLASTERS = [0xffe3b5, 0xffd3a0, 0xfff0d2, 0xf7c49b, 0xf6e2c4] as const;
const PAINTS = [0x3f6b5c, 0x4a6b86, 0x7a4a35, 0x56684a] as const;
/** Both halves of Citadel are the same, so its sites have colours to tell where one is: copper in the west, and teal in the east. */
const SITES = { west: { stone: 0xffb48c, metal: 0xc65a30, paint: 0xa8431f }, east: { stone: 0xa9d8d2, metal: 0x2b8694, paint: 0x176c78 } } as const;
function siteOf({ min, max }: MapSolid) {
  const x = (min.x + max.x) / 2;
  if (x < 800) return SITES.west;
  return x > CITADEL.width - 800 ? SITES.east : undefined;
}
const CITADEL_LOOK: MapLook = {
  sky: { top: 0x4f7fb8, horizon: 0xe9e2d6 },
  sun: 0xffe8c4,
  style: "town",
  materials: {
    paving: "cobblestone_floor_08",
    plaster: "painted_plaster_wall",
    stone: "sandstone_blocks_05",
    wood: "wood_planks",
    metal: "container_side",
    roof: "clay_roof_tiles_02",
  },
  accentOf: (solid) => siteOf(solid)?.paint ?? oneOf(PAINTS, solid),
  colorOf: (solid) => {
    const site = siteOf(solid);
    if (materialOf(solid) === "metal") return site?.metal ?? 0x8d969e;
    if (materialOf(solid) === "wood") return 0xffe2bd;
    if (solid.kind === "floor") return 0xe9dcc6;
    if (solid.kind === "wall") return oneOf(PLASTERS, solid);
    return site?.stone ?? 0xf6e4c4;
  },
};

export const lookOf = ({ id }: Map3d): MapLook => (id === CITADEL.id ? CITADEL_LOOK : ARENA_LOOK);
