/** The guns as models, with the places where hands go. Everything looks along +x from the hand on the grip. */
import type { GunId, Vec3 } from "@pragyan0000/arena-game-core";
import type { Material, Mesh } from "three";
import { type Group, MeshStandardMaterial, type Object3D } from "three";
import { type Assets3d, materialsOf, meshesOf } from "./assets.js";
import { boxGun } from "./models.js";

export interface GunShape {
  /** The end of the barrel, from the grip. */
  readonly muzzle: Vec3;
  /** Where the other hand holds it. */
  readonly support: Vec3;
  /** Whether that hand is under the barrel, and not around the first one. */
  readonly long: boolean;
}
export const GUN_SHAPES: Readonly<Record<GunId, GunShape>> = {
  pistol: { muzzle: { x: 11.6, y: 2.9, z: 0 }, support: { x: 0.6, y: -1.2, z: -1.2 }, long: false },
  smg: { muzzle: { x: 20.6, y: 4.5, z: 0 }, support: { x: 13, y: 3, z: 0 }, long: true },
  shotgun: { muzzle: { x: 46, y: 3.4, z: 0 }, support: { x: 19.5, y: 0.6, z: 0 }, long: true },
  sniper: { muzzle: { x: 50.3, y: 3.2, z: 0 }, support: { x: 15.5, y: 0, z: 0 }, long: true },
};
/** How far each gun jumps back with a shot. */
export const GUN_KICKS: Readonly<Record<GunId, number>> = { pistol: 2.6, smg: 1.6, shotgun: 5.5, sniper: 6 };

/** A gun to put into a scene. The model is shared, so only the first one costs memory. */
export function gunModel(assets: Assets3d, weapon: GunId): Object3D {
  const model = assets.guns.get(weapon);
  return model ? model.clone() : boxGun(weapon);
}

/**
 * A gun for the player's own hands, with materials of its own. They are drawn in other light than the
 * guns in the world, and Three.js would prepare a shared material for the one and the other in every frame.
 */
export function ownGunModel(assets: Assets3d, weapon: GunId): Object3D {
  const model = gunModel(assets, weapon);
  const copies = new Map<Material, Material>();
  const copyOf = (material: Material) => {
    const copy = copies.get(material) ?? material.clone();
    copies.set(material, copy);
    return copy;
  };
  for (const mesh of meshesOf(model)) mesh.material = Array.isArray(mesh.material) ? mesh.material.map(copyOf) : copyOf(mesh.material);
  return model;
}

/** Models without a texture are plain colours of one roughness. Real guns are steel here and polymer there. */
export function finishGuns(guns: Assets3d["guns"]): void {
  for (const weapon of ["smg", "shotgun"] as const) for (const material of materials(guns.get(weapon))) {
    const { r, g, b } = material.color;
    const lightness = (r + g + b) / 3;
    if (material.map) Object.assign(material, { roughness: 0.5, metalness: 0.35 });
    // Light parts are bare steel, and dark ones coated.
    else if (lightness > 0.06) Object.assign(material, { roughness: 0.34, metalness: 0.9 });
    else {
      material.color.setScalar(Math.max(0.018, lightness));
      Object.assign(material, { roughness: lightness > 0.02 ? 0.42 : 0.62, metalness: lightness > 0.02 ? 0.6 : 0.1 });
    }
  }
}

const materials = (model: Group | undefined): MeshStandardMaterial[] =>
  model ? meshesOf(model).flatMap((mesh: Mesh) => materialsOf(mesh).filter((material) => material instanceof MeshStandardMaterial)) : [];
