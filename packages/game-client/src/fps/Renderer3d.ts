/**
 * Draws the 3D mode with Three.js (F8-T01 to F8-T03, F9-T01 to F9-T04). World units and axes
 * are game-core's: about 50 to a metre, y up. The only view is from the player's eyes. It
 * draws what it is given, and decides nothing.
 */
import { EYE_HEIGHT, type GunId, type Map3d, type MapSolid, type Vec3 } from "@pragyan0000/arena-game-core";
import type { Arena3dStateSnapshot } from "@pragyan0000/arena-protocol";
import {
  AmbientLight,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  Color,
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  Quaternion,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  SphereGeometry,
  Sprite,
  Vector3,
  WebGLRenderer,
} from "three";
import type { ArenaRenderer } from "../render/ArenaRenderer.js";
import { COLORS, colorOf } from "../render/colors.js";
import { BULLET_LOOKS } from "../render/weapons.js";
import type { DrawnBullet3d, Impact3d } from "./BulletTracks3d.js";
import type { Look } from "./look.js";
import { mapGeometries } from "./mapGeometry.js";
import { GUN_KICKS, GUN_LENGTHS, ammoGeometry, bodyGeometry, gunGeometry, headGeometry, healthGeometry, nameLabel, visorGeometry } from "./models.js";
import { directionOf, plus, times } from "./vectors.js";

// Limits that keep an ordinary laptop at 60 fps (F8-T06).
/** A 4K or phone screen would otherwise have to draw 4 to 9 times as many pixels. */
const MAX_PIXEL_RATIO = 1.5;
const SHADOW_MAP_SIZE = 2048;

/** Up and down, in degrees. On a 16:9 screen that is about 97° from left to right. */
const FIELD_OF_VIEW = 65;
/** Closer than the eye ever gets to a wall (20) or a ceiling (10), also in the corners of the picture. */
const NEAR = 4;
const FAR = 5000;
const SKY_RADIUS = 4000;

const KIND_COLORS: Readonly<Record<MapSolid["kind"], number>> = {
  floor: 0x8fa3b5,
  wall: 0xb9c4d6,
  platform: 0x6fa8c9,
  ramp: 0xe0a85c,
  crate: 0xc98552,
};
const SKY = { top: 0x3d7fc4, horizon: 0xcfe3f2, below: 0x55677d } as const;

/** Bullets drawn at once, at most: 8 shotguns have about 100 in the air. */
const MAX_BULLETS = 256;
const IMPACT_MS = 180;
const MUZZLE_MS = 50;
/** A gun is back in place after this. */
const KICK_MS = 130;
const ZONE_HEIGHT = 500;
/** Where the player's own gun is held, seen from the eye: ahead, up and to the right. */
const GRIP = { ahead: 24, up: -11, right: 11 } as const;
/** Where others hold theirs, from their feet. */
const HOLD = { ahead: 12, up: 60, right: 9 } as const;

/** What is drawn of another player this frame. */
export interface DrawnPlayer3d extends Vec3, Look {
  readonly name: string;
  readonly alive: boolean;
  readonly weapon: GunId;
}
/** The player's own gun. `reload` goes from 0 to 1 while reloading. */
export interface OwnGun {
  readonly weapon: GunId;
  readonly reload: number | undefined;
}

export class Renderer3d implements ArenaRenderer {
  readonly #host: HTMLElement;
  readonly #webgl: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, NEAR, FAR);
  readonly #sky = sky();
  readonly #pattern = tilePattern();
  /** The own gun is drawn afterwards, over everything else: it would reach into the walls. */
  readonly #handScene = new Scene();
  readonly #handCamera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 1, 200);
  readonly #hand = new Group();
  readonly #handMaterial = new MeshLambertMaterial({ color: 0x2c3448 });
  readonly #handFlash = flash();
  #handGun: Mesh | undefined;
  #handWeapon: GunId | undefined;
  #ownShotAt = -Infinity;

  readonly #players = new Map<string, PlayerModel>();
  readonly #pickups = new Map<string, Mesh>();
  readonly #zone = zoneWall(0.2);
  readonly #nextZone = zoneWall(0.35);
  readonly #bullets = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ color: COLORS.bullet }), MAX_BULLETS);
  readonly #impactShape = new SphereGeometry(1, 8, 6);
  #impacts: Array<{ readonly mesh: Mesh<SphereGeometry, MeshBasicMaterial>; readonly startMs: number }> = [];
  #size = "";

  /** Throws if the browser has no WebGL 2. */
  constructor(host: HTMLElement, map: Map3d) {
    this.#host = host;
    this.#webgl = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.#webgl.shadowMap.enabled = true;
    // The map never moves, so its shadows are drawn once.
    this.#webgl.shadowMap.autoUpdate = false;
    this.#webgl.shadowMap.needsUpdate = true;
    this.#pattern.anisotropy = Math.min(8, this.#webgl.capabilities.getMaxAnisotropy());
    // First left and right, then up and down, so that the horizon stays level.
    this.#camera.rotation.order = "YXZ";
    this.#scene.add(this.#sky, new HemisphereLight(0xdcebff, 0x6b6257, 1.6), sun(map));
    for (const [kind, geometry] of mapGeometries(map)) {
      const mesh = new Mesh(geometry, new MeshLambertMaterial({ color: KIND_COLORS[kind], map: this.#pattern }));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.#scene.add(mesh);
    }
    this.#bullets.frustumCulled = false;
    this.#zone.position.set(map.width / 2, ZONE_HEIGHT / 2, map.depth / 2);
    this.#nextZone.position.set(map.width / 2, 2, map.depth / 2);
    this.#nextZone.material.color.set(COLORS.nextZone);
    this.#scene.add(this.#zone, this.#nextZone, this.#bullets);
    const lamp = new DirectionalLight(0xffffff, 2);
    lamp.position.set(-1, 2, 1.5);
    this.#hand.add(this.#handFlash);
    this.#handScene.add(this.#hand, lamp, new AmbientLight(0xffffff, 1.2));
    this.#webgl.autoClear = false;
    this.#warmUp();
    host.appendChild(this.canvas);
  }

  get canvas(): HTMLCanvasElement {
    return this.#webgl.domElement;
  }

  layout(): void {
    const { clientWidth: width, clientHeight: height } = this.#host;
    const ratio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
    const size = `${width},${height},${ratio}`;
    if (size === this.#size || width === 0 || height === 0) return;
    this.#size = size;
    this.#webgl.setPixelRatio(ratio);
    this.#webgl.setSize(width, height);
    for (const camera of [this.#camera, this.#handCamera]) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
  }

  /** `feet` is a player's position. */
  lookFrom(feet: Vec3, { yaw, pitch }: Look): void {
    this.#camera.position.set(feet.x, feet.y + EYE_HEIGHT, feet.z);
    // A Three.js camera looks along -z, and turns the other way round.
    this.#camera.rotation.set(pitch, -yaw - Math.PI / 2, 0);
    this.#sky.position.copy(this.#camera.position);
  }

  /**
   * Compiles every shader while the player is still connecting: the first gun, pickup or
   * impact in a match would stop the picture otherwise. The samples stay in the scene,
   * hidden, because Three.js drops a shader with the last material that uses it.
   */
  #warmUp(): void {
    const nobody = new PlayerModel("", { name: "", alive: true, weapon: "pistol", x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });
    const pickup = new Mesh(ammoGeometry(), new MeshLambertMaterial({ emissive: COLORS.health }));
    const impact = new Mesh(new SphereGeometry(1, 3, 2), new MeshBasicMaterial({ transparent: true, depthWrite: false }));
    const samples = new Group().add(nobody.root, pickup, impact);
    samples.visible = false;
    this.#scene.add(samples);
    this.drawOwnGun({ weapon: "pistol", reload: undefined }, 0);
    this.#webgl.compile(this.#scene, this.#camera);
    this.#webgl.compile(this.#handScene, this.#handCamera);
    this.drawOwnGun(undefined, 0);
  }

  /** The own gun. Undefined: none, for somebody who is out. */
  drawOwnGun(gun: OwnGun | undefined, nowMs: number): void {
    this.#hand.visible = gun !== undefined;
    if (!gun) return;
    const { weapon, reload } = gun;
    if (weapon !== this.#handWeapon) {
      this.#handGun?.geometry.dispose();
      this.#handGun?.removeFromParent();
      this.#handGun = new Mesh(gunGeometry(weapon), this.#handMaterial);
      this.#hand.add(this.#handGun);
      this.#handWeapon = weapon;
    }
    const kick = kickAt(this.#ownShotAt, nowMs);
    // Down and up again while the magazine is changed.
    const lowered = reload === undefined ? 0 : Math.sin(Math.PI * Math.min(1, Math.max(0, reload)));
    this.#hand.position.set(GRIP.right, GRIP.up - 12 * lowered, -GRIP.ahead + GUN_KICKS[weapon] * kick);
    // From +x to where the camera looks, which is -z.
    this.#hand.rotation.set(0, Math.PI / 2, 0.06 * kick * GUN_KICKS[weapon] * 0.3 - 0.7 * lowered);
    this.#handFlash.position.set(GUN_LENGTHS[weapon] + 3, 2, 0);
    this.#handFlash.visible = nowMs - this.#ownShotAt < MUZZLE_MS;
  }

  /** The other players. Whoever is no longer in `players` is gone. */
  drawPlayers(players: Readonly<Record<string, DrawnPlayer3d>>, nowMs: number): void {
    for (const [id, model] of this.#players) {
      if (id in players) continue;
      model.dispose();
      this.#players.delete(id);
    }
    for (const [id, player] of Object.entries(players)) {
      let model = this.#players.get(id);
      if (!model) {
        model = new PlayerModel(id, player);
        this.#players.set(id, model);
        this.#scene.add(model.root);
      }
      model.update(player, nowMs);
    }
  }

  /** The flash and the recoil of a gun. Without an id, the player's own. */
  gunshot(shooterId: string | undefined, nowMs: number): void {
    if (shooterId === undefined) this.#ownShotAt = nowMs;
    else this.#players.get(shooterId)?.shoot(nowMs);
  }

  drawBullets(bullets: readonly DrawnBullet3d[]): void {
    this.#bullets.count = Math.min(MAX_BULLETS, bullets.length);
    for (let i = 0; i < this.#bullets.count; i++) {
      const { weapon, at, direction, flown } = bullets[i]!;
      const { radius, trail } = BULLET_LOOKS[weapon];
      const length = Math.max(4, Math.min(trail, flown));
      const middle = plus(at, times(direction, -length / 2));
      scratch.turn.setFromUnitVectors(AHEAD, scratch.direction.set(direction.x, direction.y, direction.z));
      this.#bullets.setMatrixAt(i, scratch.matrix.compose(scratch.position.set(middle.x, middle.y, middle.z), scratch.turn, scratch.size.set(length, radius * 0.4, radius * 0.4)));
    }
    this.#bullets.instanceMatrix.needsUpdate = true;
  }

  impact({ at, weapon, reason }: Impact3d, nowMs: number): void {
    const mesh = new Mesh(this.#impactShape, new MeshBasicMaterial({ color: reason === "hit" ? COLORS.danger : COLORS.muzzle, transparent: true, depthWrite: false }));
    mesh.position.set(at.x, at.y, at.z);
    mesh.scale.setScalar(BULLET_LOOKS[weapon].impact * 0.3);
    this.#scene.add(mesh);
    this.#impacts.push({ mesh, startMs: nowMs });
  }

  drawZone({ x, z, radius, nextRadius }: Arena3dStateSnapshot["zone"]): void {
    this.#zone.visible = radius > 0;
    this.#zone.position.set(x, ZONE_HEIGHT / 2, z);
    this.#zone.scale.set(radius, ZONE_HEIGHT, radius);
    this.#nextZone.visible = nextRadius > 0;
    this.#nextZone.position.set(x, 2, z);
    this.#nextZone.scale.set(nextRadius, 4, nextRadius);
  }

  drawPickups(pickups: Arena3dStateSnapshot["pickups"], nowMs: number): void {
    for (const [id, mesh] of this.#pickups) {
      if (id in pickups) continue;
      disposeMesh(mesh);
      this.#pickups.delete(id);
    }
    for (const [id, { kind, x, y, z }] of Object.entries(pickups)) {
      let mesh = this.#pickups.get(id);
      if (!mesh) {
        const color = kind === "health" ? COLORS.health : COLORS.cooldownReset;
        mesh = new Mesh(kind === "health" ? healthGeometry() : ammoGeometry(), new MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.35 }));
        this.#pickups.set(id, mesh);
        this.#scene.add(mesh);
      }
      mesh.position.set(x, y + 26 + 4 * Math.sin(nowMs / 400), z);
      mesh.rotation.y = nowMs / 900;
    }
  }

  render(nowMs: number): void {
    this.#impacts = this.#impacts.filter(({ mesh, startMs }) => {
      const left = 1 - (nowMs - startMs) / IMPACT_MS;
      mesh.material.opacity = Math.max(0, left);
      if (left > 0) return true;
      mesh.material.dispose();
      mesh.removeFromParent();
      return false;
    });
    this.#webgl.clear();
    this.#webgl.render(this.#scene, this.#camera);
    if (!this.#hand.visible) return;
    this.#webgl.clearDepth();
    this.#webgl.render(this.#handScene, this.#handCamera);
  }

  destroy(): void {
    for (const scene of [this.#scene, this.#handScene]) {
      scene.traverse((object) => {
        if (object instanceof Mesh) disposeParts(object);
        if (object instanceof Sprite) disposeLabel(object);
        if (object instanceof InstancedMesh || object instanceof DirectionalLight) object.dispose();
      });
    }
    this.#handMaterial.dispose();
    this.#impactShape.dispose();
    this.#pattern.dispose();
    this.#webgl.dispose();
    // Browsers allow only a few at a time, and would otherwise free it much later.
    this.#webgl.forceContextLoss();
    this.canvas.remove();
  }
}

const AHEAD = new Vector3(1, 0, 0);
/** Reused for every bullet of every frame. */
const scratch = { matrix: new Matrix4(), position: new Vector3(), direction: new Vector3(), size: new Vector3(), turn: new Quaternion() };

/** Where the end of the player's own gun is, seen from `eye`: their bullets seem to come from there. */
export function muzzleOf(eye: Vec3, look: Look, weapon: GunId): Vec3 {
  const right = { x: -Math.sin(look.yaw), y: 0, z: Math.cos(look.yaw) };
  const up = directionOf({ yaw: look.yaw, pitch: look.pitch + Math.PI / 2 });
  return plus(eye, plus(times(directionOf(look), GRIP.ahead + GUN_LENGTHS[weapon]), plus(times(right, GRIP.right), times(up, GRIP.up))));
}

/** 1 at the moment of a shot, and 0 once the gun is back in place. */
const kickAt = (shotAt: number, nowMs: number) => Math.max(0, 1 - (nowMs - shotAt) / KICK_MS);

class PlayerModel {
  readonly root = new Group();
  readonly #weapon: GunId;
  readonly #color: number;
  readonly #body: Mesh<ReturnType<typeof bodyGeometry>, MeshLambertMaterial>;
  readonly #head: Mesh;
  /** Turns up and down with the aim. */
  readonly #arms = new Group();
  readonly #flash = flash();
  readonly #label: Sprite;
  readonly #figure = new Group();
  #shotAt = -Infinity;

  constructor(id: string, { name, weapon }: DrawnPlayer3d) {
    this.#weapon = weapon;
    this.#color = colorOf(id);
    this.#body = new Mesh(bodyGeometry(), new MeshLambertMaterial({ color: this.#color }));
    this.#head = new Mesh(headGeometry(), new MeshLambertMaterial({ color: 0xe8c39e }));
    this.#head.add(new Mesh(visorGeometry(), new MeshLambertMaterial({ color: 0x1b2338 })));
    this.#arms.position.set(HOLD.ahead, HOLD.up, HOLD.right);
    this.#flash.position.set(GUN_LENGTHS[weapon] + 3, 2, 0);
    this.#arms.add(new Mesh(gunGeometry(weapon), new MeshLambertMaterial({ color: 0x39435c })), this.#flash);
    this.#label = nameLabel(name, `#${this.#color.toString(16).padStart(6, "0")}`);
    this.#figure.add(this.#body, this.#head, this.#arms);
    this.root.add(this.#figure, this.#label);
  }

  shoot(nowMs: number): void {
    this.#shotAt = nowMs;
  }

  update({ x, y, z, yaw, pitch, alive }: DrawnPlayer3d, nowMs: number): void {
    this.root.position.set(x, y, z);
    this.#figure.rotation.set(0, -yaw, 0);
    this.#arms.rotation.z = pitch;
    this.#arms.position.x = HOLD.ahead - GUN_KICKS[this.#weapon] * kickAt(this.#shotAt, nowMs);
    this.#flash.visible = alive && nowMs - this.#shotAt < MUZZLE_MS;
    this.#label.visible = alive;
    this.#body.material.color.set(alive ? this.#color : COLORS.dead);
    if (alive) return;
    // Lying on their back.
    this.#figure.rotation.set(0, -yaw, Math.PI / 2, "YXZ");
    this.root.position.y = y + 9;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.root.traverse((object) => {
      if (object instanceof Mesh) disposeParts(object);
    });
    disposeLabel(this.#label);
  }
}

function flash(): Mesh {
  const mesh = new Mesh(new SphereGeometry(2.4, 6, 5), new MeshBasicMaterial({ color: COLORS.muzzle }));
  mesh.scale.x = 1.8;
  mesh.visible = false;
  return mesh;
}

/** A see-through ring of radius 1 and height 1, to be scaled. */
function zoneWall(opacity: number): Mesh<CylinderGeometry, MeshBasicMaterial> {
  const mesh = new Mesh(new CylinderGeometry(1, 1, 1, 96, 1, true), new MeshBasicMaterial({ color: COLORS.zoneEdge, transparent: true, opacity, side: DoubleSide, depthWrite: false }));
  mesh.visible = false;
  return mesh;
}

function disposeParts({ geometry, material }: Mesh): void {
  geometry.dispose();
  for (const each of Array.isArray(material) ? material : [material]) each.dispose();
}
function disposeMesh(mesh: Mesh): void {
  mesh.removeFromParent();
  disposeParts(mesh);
}
function disposeLabel({ material }: Sprite): void {
  // The geometry is the same for all sprites, and Three.js'.
  material.map?.dispose();
  material.dispose();
}

function sun({ width, depth }: Map3d): DirectionalLight {
  const light = new DirectionalLight(0xfff1d6, 2.4);
  light.position.set(width / 2 + 500, 1200, depth / 2 - 700);
  light.target.position.set(width / 2, 0, depth / 2);
  light.target.updateMatrixWorld();
  light.castShadow = true;
  light.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  // The whole map, from corner to corner.
  const reach = Math.hypot(width, depth) / 2 + 50;
  Object.assign(light.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 100, far: 3000 });
  light.shadow.normalBias = 1.5;
  return light;
}

/** A ball around the camera, from the horizon's colour to a darker blue above. */
function sky(): Mesh<SphereGeometry, MeshBasicMaterial> {
  const geometry = new SphereGeometry(SKY_RADIUS, 24, 24);
  const position = geometry.getAttribute("position");
  const colors = new Float32Array(position.count * 3);
  const horizon = new Color(SKY.horizon);
  for (let i = 0; i < position.count; i++) {
    const height = position.getY(i) / SKY_RADIUS;
    new Color(height > 0 ? SKY.top : SKY.below).lerp(horizon, (1 - Math.abs(height)) ** 3).toArray(colors, i * 3);
  }
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true, side: BackSide, depthWrite: false }));
  mesh.renderOrder = -1;
  return mesh;
}

/** Square tiles with darker joints, so that a player can see how fast they move. Made here: no file to load, and no licence. */
function tilePattern(): DataTexture {
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const joint = Math.min(x, y, size - 1 - x, size - 1 - y) < 2;
      const checker = x < size / 2 === y < size / 2;
      const shade = joint ? 165 : checker ? 255 : 238;
      pixels.set([shade, shade, shade, 255], (y * size + x) * 4);
    }
  }
  const texture = new DataTexture(pixels, size, size);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}
