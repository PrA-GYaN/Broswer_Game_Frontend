/**
 * What the pages tell players about the 3D mode's guns and maps (F10-T07, F10-T08), read from
 * the same tables as the server. Without the game itself, so that every page can load it.
 */
import { GUNS_3D, MAPS_3D, damageAt, map3dById, type GunId } from "@pragyan0000/arena-game-core";
import { map3dIdSchema, type Map3dId } from "@pragyan0000/arena-protocol";

/** Units in a metre, for showing distances. */
const METRE = 50;

export interface DamageRow {
  /** In metres. The last row has no end. */
  readonly from: number;
  readonly to: number | undefined;
  /** HP that one bullet takes. */
  readonly head: number;
  readonly body: number;
  readonly legs: number;
}

export interface GunGuide {
  readonly rows: readonly DamageRow[];
  /** Bullets in one shot. */
  readonly pellets: number;
  readonly hasScope: boolean;
}

/** What a gun of the 3D mode does at each distance. */
export function gunGuide(gun: GunId): GunGuide {
  const { damage, pellets, scope } = GUNS_3D[gun];
  const rows = damage.map(({ upTo }, i): DamageRow => {
    const from = i === 0 ? 0 : damage[i - 1]!.upTo;
    // Any distance within the step will do.
    const at = Number.isFinite(upTo) ? upTo : from + 1;
    return { from: from / METRE, to: Number.isFinite(upTo) ? upTo / METRE : undefined, head: damageAt(gun, at, "head"), body: damageAt(gun, at, "body"), legs: damageAt(gun, at, "legs") };
  });
  return { rows, pellets, hasScope: scope !== undefined };
}

/** The maps a host can choose from. */
export const MAPS: ReadonlyArray<{ readonly id: Map3dId; readonly name: string }> = MAPS_3D.flatMap(({ id, name }) => {
  const known = map3dIdSchema.safeParse(id);
  return known.success ? [{ id: known.data, name }] : [];
});

/** Undefined for Classic's only map, and for one that this page doesn't know. */
export const mapName = (id: string): string | undefined => map3dById(id)?.name;
