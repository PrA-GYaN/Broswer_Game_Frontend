/**
 * Names over heads, and players, guns and pickups out of simple boxes (F9-T01, F9-T02): what is
 * drawn in place of a model that can't be loaded. They look along +x, and y is up.
 */
import type { GunId } from "@pragyan0000/arena-game-core";
import { BoxGeometry, CanvasTexture, Group, Mesh, MeshStandardMaterial, SRGBColorSpace, Sprite, SpriteMaterial, type BufferGeometry } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

type Box = readonly [length: number, height: number, width: number, x: number, y: number, z: number];

function boxes(list: readonly Box[]): BufferGeometry {
  const parts = list.map(([length, height, width, x, y, z]) => new BoxGeometry(length, height, width).translate(x, y, z));
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

/** Feet at the origin, 90 high, as wide as the body that bullets hit. */
const bodyGeometry = () =>
  boxes([
    [12, 34, 11, 0, 17, -7],
    [12, 34, 11, 0, 17, 7],
    [17, 32, 32, 0, 50, 0],
    [12, 8, 26, 8, 58, 0],
  ]);
const headGeometry = () => boxes([[17, 20, 17, 0, 78, 0]]);
const visorGeometry = () => boxes([[4, 6, 14, 8, 80, 0]]);

const GUN_BOXES: Readonly<Record<GunId, readonly Box[]>> = {
  pistol: [
    [17, 4, 3, 8.5, 2, 0],
    [4, 8, 3, 1, -3, 0],
  ],
  smg: [
    [16, 6, 4, 5, 1, 0],
    [12, 2.5, 2.5, 19, 2, 0],
    [4, 8, 3, 0, -5, 0],
    [3.5, 11, 2.5, 9, -7, 0],
  ],
  shotgun: [
    [18, 6, 4.5, 2, 1, 0],
    [24, 3.5, 3.5, 23, 2.5, 0],
    [12, 3.5, 5, 21, -1, 0],
    [12, 6, 3.5, -11, -2, 0],
  ],
  sniper: [
    [22, 5, 4, 3, 1, 0],
    [32, 2.2, 2.2, 30, 2, 0],
    [14, 3.6, 3.6, 5, 7, 0],
    [14, 7, 3.5, -13, -2, 0],
    [3.5, 7, 3, 0, -5, 0],
  ],
};
export const boxGun = (weapon: GunId) => new Mesh(boxes(GUN_BOXES[weapon]), new MeshStandardMaterial({ color: 0x39435c, roughness: 0.5, metalness: 0.4 }));

/** Stands, falls over, and does nothing else. */
export class BoxFigure {
  readonly root = new Group();

  constructor(color: number) {
    const head = new Mesh(headGeometry(), new MeshStandardMaterial({ color: 0xe8c39e }));
    head.add(new Mesh(visorGeometry(), new MeshStandardMaterial({ color: 0x1b2338 })));
    this.root.add(new Mesh(bodyGeometry(), new MeshStandardMaterial({ color })), head);
  }
  move(): void {
    this.root.rotation.z = 0;
    this.root.position.y = 0;
  }
  hold(): void {}
  fall(): void {
    this.root.rotation.z = Math.PI / 2;
    this.root.position.y = 9;
  }
  dispose(): void {
    this.root.removeFromParent();
    this.root.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      (object.geometry as BufferGeometry).dispose();
      (object.material as MeshStandardMaterial).dispose();
    });
  }
}

/** A cross for health, and a box of rounds for ammo. */
export const healthGeometry = () =>
  boxes([
    [22, 7, 7, 0, 0, 0],
    [7, 22, 7, 0, 0, 0],
  ]);
export const ammoGeometry = () =>
  boxes([
    [20, 12, 12, 0, 0, 0],
    [14, 4, 8, 0, 8, 0],
  ]);

const LABEL = { width: 256, height: 48 } as const;

/** A name that always faces the camera. Walls hide it, as they hide the player. */
export function nameLabel(name: string, color: string): Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = LABEL.width;
  canvas.height = LABEL.height;
  const context = canvas.getContext("2d")!;
  context.font = "600 30px system-ui, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineWidth = 6;
  context.strokeStyle = "rgb(8 11 20 / 0.85)";
  context.strokeText(name, LABEL.width / 2, LABEL.height / 2, LABEL.width - 8);
  context.fillStyle = color;
  context.fillText(name, LABEL.width / 2, LABEL.height / 2, LABEL.width - 8);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const label = new Sprite(new SpriteMaterial({ map, depthWrite: false }));
  label.scale.set(80, (80 * LABEL.height) / LABEL.width, 1);
  label.position.y = 106;
  return label;
}
