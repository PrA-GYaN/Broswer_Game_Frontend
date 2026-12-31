/**
 * The models, materials and the sky of the 3D mode, from apps/web/public/3d. Where they come
 * from is in the README there. The game never waits for them in vain: whatever can't be
 * loaded is left out, and the renderer draws something simpler in its place.
 */
import type { GunId } from "@pragyan0000/arena-game-core";
import { type AnimationClip, type Group, ImageBitmapLoader, type Material, Mesh, NoColorSpace, type Object3D, RepeatWrapping, SRGBColorSpace, Texture } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

const FOLDER = "/3d/";
/** On a connection that is too slow for all of it, the match matters more. */
const PATIENCE_MS = 25_000;

/** Scanned materials. The names are those of their source. */
export const MATERIALS = [
  "cobblestone_floor_08",
  "concrete_pavement_02",
  "painted_plaster_wall",
  "concrete_wall_008",
  "sandstone_blocks_05",
  "concrete_floor_worn_001",
  "wood_planks",
  "brown_planks_09",
  "container_side",
  "painted_metal_shutter",
  "clay_roof_tiles_02",
] as const;
export type MaterialName = (typeof MATERIALS)[number];

export interface MaterialMaps {
  readonly color: Texture;
  /** Red and green: which way the surface leans. Blue: how rough it is. */
  readonly relief: Texture;
}
export type PropName = "health" | "ammo" | "lamp";
export interface Operator {
  readonly scene: Group;
  readonly clips: readonly AnimationClip[];
}
export interface Assets3d {
  readonly materials: ReadonlyMap<MaterialName, MaterialMaps>;
  /** They look along +x, with the hand at the origin. */
  readonly guns: ReadonlyMap<GunId, Group>;
  readonly props: ReadonlyMap<PropName, Group>;
  readonly operator: Operator | undefined;
  readonly sky: Texture | undefined;
}

const NOTHING: Assets3d = { materials: new Map(), guns: new Map(), props: new Map(), operator: undefined, sky: undefined };
let loading: Promise<Assets3d> | undefined;

/** Once for each visit: the next match has them at once. */
export function loadAssets(): Promise<Assets3d> {
  const started = (loading ??= loadAll());
  const tooLate = new Promise<Assets3d>((resolve) => setTimeout(resolve, PATIENCE_MS, NOTHING));
  return Promise.race([started, tooLate]);
}

async function loadAll(): Promise<Assets3d> {
  // Decoded beside the page, which keeps running. A bitmap can't be turned over later, so it is now.
  const images = new ImageBitmapLoader().setOptions({ imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const models = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  let missing = false;
  const orNothing = async <T>(what: string, load: Promise<T>): Promise<T | undefined> => {
    try {
      return await load;
    } catch (error) {
      missing = true;
      console.warn(`Could not load ${what}:`, error);
      return undefined;
    }
  };
  const image = async (name: string, isColor: boolean) => {
    const texture = new Texture(await images.loadAsync(`${FOLDER}${name}.webp`));
    texture.flipY = false;
    texture.needsUpdate = true;
    texture.colorSpace = isColor ? SRGBColorSpace : NoColorSpace;
    return texture;
  };
  const maps = async (name: MaterialName): Promise<MaterialMaps> => {
    const [color, relief] = await Promise.all([image(name, true), image(`${name}_relief`, false)]);
    for (const texture of [color, relief]) texture.wrapS = texture.wrapT = RepeatWrapping;
    return { color, relief };
  };
  const model = async (name: string) => (await models.loadAsync(`${FOLDER}${name}.glb`)).scene;
  const all = async <K extends string, V>(names: readonly K[], load: (name: K) => Promise<V>): Promise<ReadonlyMap<K, V>> => {
    const loaded = await Promise.all(names.map(async (name) => [name, await orNothing(name, load(name))] as const));
    return new Map(loaded.flatMap(([name, value]) => (value === undefined ? [] : [[name, value] as const])));
  };
  const [materials, guns, props, operator, sky] = await Promise.all([
    all(MATERIALS, maps),
    all(["pistol", "smg", "shotgun", "sniper"], model),
    all(["health", "ammo", "lamp"], model),
    orNothing(
      "operator",
      models.loadAsync(`${FOLDER}operator.glb`).then(({ scene, animations }): Operator => ({ scene, clips: animations })),
    ),
    orNothing("sky", image("sky_day", true)),
  ]);
  // Another try with the next match.
  if (missing) loading = undefined;
  return { materials, guns, props, operator, sky };
}

/** Every mesh below `root`. */
export function meshesOf(root: Object3D): Mesh[] {
  const meshes: Mesh[] = [];
  root.traverse((object) => {
    if (object instanceof Mesh) meshes.push(object);
  });
  return meshes;
}
export const materialsOf = ({ material }: Mesh): readonly Material[] => (Array.isArray(material) ? material : [material]);
