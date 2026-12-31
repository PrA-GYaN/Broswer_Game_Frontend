/**
 * Draws the 3D mode with Three.js (F8-T01 to F8-T03, F9-T01 to F9-T04, F10). World units and axes
 * are game-core's: about 50 to a metre, y up. The only view is from the player's eyes. It
 * draws what it is given, and decides nothing.
 */
import { EYE_HEIGHT, type GunId, type Map3d, type MapDoor, type MapSolid, type Vec3 } from "@pragyan0000/arena-game-core";
import type { Arena3dStateSnapshot } from "@pragyan0000/arena-protocol";
import type {
  MeshPhongMaterial} from "three";
import {
  ACESFilmicToneMapping,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  type BufferGeometry,
  CircleGeometry,
  Color,
  DirectionalLight,
  Fog,
  Frustum,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  PMREMGenerator,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  Scene,
  Sphere,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  type Texture,
  Vector3,
  WebGLRenderer,
} from "three";
import type { ArenaRenderer } from "../render/ArenaRenderer.js";
import { HostSize } from "../render/HostSize.js";
import { ZoneEdge } from "../render/ZoneEdge.js";
import { COLORS, colorOf } from "../render/colors.js";
import { BULLET_LOOKS } from "../render/weapons.js";
import { MAX_MARKS, type DrawnShot, type Mark } from "./ShotTracks3d.js";
import { type Assets3d, loadAssets, meshesOf } from "./assets.js";
import { Sharpness } from "./Sharpness.js";
import { ZONE_COLORS, dustPicture, flash, holePicture, softShadow, zoneWall } from "./effects.js";
import { GUN_KICKS, GUN_SHAPES, finishGuns, gunModel, ownGunModel } from "./guns.js";
import type { Look } from "./look.js";
import { SURFACES, mapGeometries, solidGeometry, type Surface } from "./mapGeometry.js";
import { lookOf, type MapLook } from "./mapLooks.js";
import { HideableGroup } from "./HideableGroup.js";
import { BoxFigure, ammoGeometry, healthGeometry, nameLabel } from "./models.js";
import { OperatorFigure, OwnArms } from "./operator.js";
import { lampPlaces } from "./scenery.js";
import { type Shading, type SurfaceLook, noShading, shade, surfaceMaterial } from "./surfaceMaterials.js";
import { directionOf, lengthOf, minus, plus, times } from "./vectors.js";

// Limits that keep an ordinary laptop at 60 fps (F8-T06).
/** A 4K or phone screen would otherwise have to draw 4 to 9 times as many pixels. */
const MAX_PIXEL_RATIO = 1.5;
const SHADOW_MAP_SIZE = 4096;

/** Up and down, in degrees. On a 16:9 screen that is about 97° from left to right. */
export const FIELD_OF_VIEW = 65;
/** Closer than the eye ever gets to a wall (20) or a ceiling (10), also in the corners of the picture. */
const NEAR = 4;
const FAR = 7000;
const SKY_RADIUS = 6000;
/** Where the sun is, seen from the middle of the map, and how far the sky's picture is turned to have its own there. */
const SUN = new Vector3(500, 1200, -700);
const SKY_TURN = 0.385;
/** The picture ends just below the horizon. */
const SKY_PART = 1088 / 2048;

const SURFACE_LOOKS: Readonly<Record<Surface, SurfaceLook>> = {
  paving: { shine: 0.5, relief: 1, plain: 0.24 },
  plaster: { shine: 0.1, relief: 0.8, plain: 0.38 },
  stone: { shine: 0.25, relief: 1, plain: 0.34 },
  wood: { shine: 0.3, relief: 1, plain: 0.2 },
  metal: { shine: 0.6, relief: 1, plain: 0.5 },
  roof: { shine: 0.25, relief: 1, plain: 0.2 },
  trim: { shine: 0.3, relief: 1, plain: 0.6 },
};

/** Tracers drawn at once, at most: 8 shotguns that all fire make 64. */
const MAX_TRACERS = 128;
const TRACER_MS = 80;
/** Of a mark on the wall. */
const MARK_SIZE = 4.4;
/** A door is all the way down, or up again, after this. */
const DOOR_MS = 220;
const SWITCH_COLORS = { open: 0x4ade80, closed: 0xff5d73 } as const;
const PUFF_MS = 420;
const MUZZLE_MS = 50;
/** A gun is back in place after this. */
const KICK_MS = 130;
const ZONE_HEIGHT = 500;
/** Where the player's own gun is held, seen from the eye: ahead, up and to the right. */
const GRIP = { ahead: 21, up: -11, right: 8.5 } as const;
/** Where others hold theirs, from their feet. */
const HOLD = { long: { ahead: 10, up: 63, right: 5 }, short: { ahead: 21, up: 63, right: 2.5 } } as const;
const holdOf = (weapon: GunId) => (GUN_SHAPES[weapon].long ? HOLD.long : HOLD.short);

/** What is drawn of another player this frame. */
export interface DrawnPlayer3d extends Vec3, Look {
  readonly name: string;
  readonly alive: boolean;
  readonly weapon: GunId;
}
/** Where the player looks from, and how much larger the scope shows everything. */
export interface View {
  /** The player's position. */
  readonly feet: Vec3;
  readonly look: Look;
  readonly zoom: number;
}
/** The player's own gun. `reload` goes from 0 to 1 while reloading. */
export interface OwnGun {
  readonly weapon: GunId;
  readonly reload: number | undefined;
}

/** That of the last match, on the same computer: the next one needn't find out again. */
let lastSharpness = 1;

export class Renderer3d implements ArenaRenderer {
  readonly #room: HostSize;
  readonly #webgl: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, NEAR, FAR);
  readonly #sky: Mesh<SphereGeometry, MeshBasicMaterial>;
  readonly #sun = new DirectionalLight(0xffffff, 3.9);
  /** What shaded walls get: from the sky above, from the ground, and from sunlit walls across the street. */
  readonly #skylight = new HemisphereLight(0xcfe2ff, 0xb99f7c, 1.9);
  readonly #bounce = new DirectionalLight(0xffe2bd, 0.55);
  readonly #assets: Assets3d;
  readonly #shading: Shading = noShading();
  /** By the name of their material: both maps have their own. */
  readonly #surfaces = new Map<string, MeshPhongMaterial>();
  readonly #doorMetal: MeshPhongMaterial;
  readonly #outline = new MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 });
  #light: Texture | undefined;
  #map: Map3d | undefined;
  readonly #ground = new Group();
  #doors: DoorModel[] = [];
  #zoom = 1;
  /** The own gun is drawn afterwards, over everything else: it would reach into the walls. */
  readonly #handScene = new Scene();
  readonly #handCamera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 1, 200);
  readonly #hand = new Group();
  readonly #handFlash = flash();
  #arms: OwnArms | undefined;
  readonly #handGuns = new Map<GunId, Object3D>();
  #handWeapon: GunId | undefined;
  /** How far the gun lags behind the view, and how far into a step the player is. */
  #sway = { yaw: 0, pitch: 0, step: 0, walking: 0, lastMs: 0 };
  #view: View | undefined;
  #lastView: View | undefined;
  /** What the camera can see. */
  readonly #inView = new Frustum();
  #ownShotAt = -Infinity;

  readonly #players = new Map<string, PlayerModel>();
  readonly #pickups = new Map<string, PickupModel>();
  readonly #zone = zoneWall(ZONE_COLORS.now, 0.42);
  readonly #nextZone = zoneWall(ZONE_COLORS.next, 0.5);
  readonly #zoneEdge = new ZoneEdge();
  readonly #tracers = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ color: new Color(COLORS.bullet).multiplyScalar(1.6), toneMapped: false }), MAX_TRACERS);
  #flying: Array<{ readonly from: Vec3; readonly to: Vec3; readonly width: number; readonly startMs: number }> = [];
  readonly #marks = new InstancedMesh(
    new PlaneGeometry(MARK_SIZE, MARK_SIZE),
    new MeshBasicMaterial({ map: holePicture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    MAX_MARKS,
  );
  #marked: readonly Mark[] = [];
  readonly #dust = dustPicture();
  #puffs: Array<{ readonly sprite: Sprite; readonly size: number; readonly rises: number; readonly startMs: number }> = [];
  #size = "";
  /** The part of the canvas, each way, that is drawn. */
  #drawnPart = 0;
  readonly #sharpness = new Sharpness(lastSharpness);
  /** When the work on this frame began, and how long that on the last one took. */
  #startedMs = 0;
  #busyMs = 0;

  /** Rejects if the browser has no WebGL 2, before anything is downloaded. The page keeps running meanwhile. */
  static async open(host: HTMLElement): Promise<Renderer3d> {
    const webgl = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    const renderer = new Renderer3d(host, webgl, await loadAssets());
    await renderer.#warmUp();
    // What isn't drawn of the canvas is outside of its place.
    host.style.overflow = "hidden";
    host.appendChild(renderer.canvas);
    return renderer;
  }

  private constructor(host: HTMLElement, webgl: WebGLRenderer, assets: Assets3d) {
    this.#room = new HostSize(host);
    this.#assets = assets;
    this.#webgl = webgl;
    this.#webgl.toneMapping = ACESFilmicToneMapping;
    this.#webgl.toneMappingExposure = 1.08;
    this.#webgl.shadowMap.enabled = true;
    // The map never moves, so its shadows are drawn once.
    this.#webgl.shadowMap.autoUpdate = false;
    this.#webgl.shadowMap.needsUpdate = true;
    const anisotropy = Math.min(8, this.#webgl.capabilities.getMaxAnisotropy());
    for (const { color, relief } of assets.materials.values()) color.anisotropy = relief.anisotropy = anisotropy;
    finishGuns(assets.guns);
    this.#doorMetal = surfaceMaterial(assets.materials.get("painted_metal_shutter"), { shine: 0.6, relief: 1, plain: 0.4 }, this.#shading);
    this.#sky = sky(assets.sky);
    // First left and right, then up and down, so that the horizon stays level.
    this.#camera.rotation.order = "YXZ";
    this.#bounce.position.set(-500, 300, 700);
    this.#sun.castShadow = true;
    const shadowSize = Math.min(SHADOW_MAP_SIZE, this.#webgl.capabilities.maxTextureSize);
    this.#sun.shadow.mapSize.set(shadowSize, shadowSize);
    this.#sun.shadow.normalBias = 1.2;
    this.#sun.shadow.radius = 1.6;
    this.#scene.add(this.#sky, this.#skylight, this.#bounce, this.#sun, this.#sun.target, this.#ground);
    for (const many of [this.#tracers, this.#marks]) {
      many.frustumCulled = false;
      many.count = 0;
    }
    this.#marks.renderOrder = 2;
    this.#scene.add(this.#zone, this.#nextZone, this.#tracers, this.#marks);
    const lamp = new DirectionalLight(0xfff0d8, 2.4);
    lamp.position.set(-1, 2, 1.5);
    this.#hand.add(this.#handFlash);
    this.#handScene.add(this.#hand, lamp);
    if (assets.operator) {
      this.#arms = new OwnArms(assets.operator);
      this.#handScene.add(this.#arms.root);
    }
    this.#webgl.autoClear = false;
    // It stays where it is. Otherwise Three.js would work out every place in it again in every frame.
    this.#scene.matrixAutoUpdate = false;
    this.#lightFrom(0xe9dcc6, 0xe9e2d6);
  }

  get canvas(): HTMLCanvasElement {
    return this.#webgl.domElement;
  }

  layout(): void {
    this.#startedMs = performance.now();
    const { width, height } = this.#room;
    if (width === 0 || height === 0) return;
    const ratio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
    const size = `${width},${height},${ratio}`;
    if (size !== this.#size) {
      this.#size = size;
      this.#drawnPart = 0;
      this.#webgl.setDrawingBufferSize(width, height, ratio);
      Object.assign(this.canvas.style, { width: `${width}px`, height: `${height}px` });
      for (const camera of [this.#camera, this.#handCamera]) {
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      }
    }
    if (this.#sharpness.value !== this.#drawnPart) this.#drawPart(this.#sharpness.value);
  }

  /**
   * Draws only a corner of the canvas, and has the page show it as large as all of it. With a
   * smaller canvas the picture would look the same, but all its buffers would be made anew, and
   * that stops the page for 20 to 60 ms on a slow computer: a jerk with every change.
   */
  #drawPart(part: number): void {
    this.#drawnPart = part;
    const { canvas } = this;
    const ratio = this.#webgl.getPixelRatio();
    const [width, height] = [Math.round(canvas.width * part), Math.round(canvas.height * part)];
    // A pixel more on each side than is shown. The browser mixes neighbours when it enlarges the picture, and would draw a line at two edges.
    const more = part < 1 ? 1 : 0;
    this.#webgl.setViewport(-more / ratio, -more / ratio, (width + 2 * more) / ratio, (height + 2 * more) / ratio);
    // WebGL counts from the bottom left.
    canvas.style.transformOrigin = "0 100%";
    canvas.style.transform = part < 1 ? `scale(${canvas.width / width}, ${canvas.height / height})` : "";
  }

  /** Puts up the map the match is played on. Does nothing if it is there already. */
  showMap(map: Map3d): void {
    if (map === this.#map) return;
    this.#map = map;
    for (const old of [...this.#ground.children]) {
      old.removeFromParent();
      if (old instanceof InstancedMesh) old.dispose();
      // A lamp's shape is the model's.
      else if (old instanceof Mesh) (old.geometry as BufferGeometry).dispose();
    }
    for (const door of this.#doors) door.dispose();
    const look = lookOf(map);
    shade(this.#shading, map);
    for (const [surface, geometry] of mapGeometries(map, look)) {
      const mesh = new Mesh(geometry, this.#surfaceOf(surface, look));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // First only how far away everything is, so that no wall is painted that is behind another one.
      this.#ground.add(mesh);
      if (surface === "trim" || surface === "roof") continue;
      const outline = new Mesh(geometry, this.#outline);
      outline.renderOrder = -1;
      this.#ground.add(outline);
    }
    this.#hangLamps(map, look);
    // Nothing of the map moves, so its places are worked out once and not in every frame.
    this.#ground.updateMatrixWorld(true);
    this.#ground.traverse((object) => (object.matrixAutoUpdate = false));
    this.#doors = map.doors.map((door) => new DoorModel(door, this.#doorMetal));
    for (const { root } of this.#doors) this.#scene.add(root);
    if (!this.#assets.sky) paintSky(this.#sky, look.sky);
    this.#scene.fog = new Fog(look.sky.horizon, 1100, 6500);
    this.#webgl.setClearColor(look.sky.horizon);
    shineOn(this.#sun, map, look.sun);
    this.#webgl.shadowMap.needsUpdate = true;
  }

  #surfaceOf(surface: Surface, look: MapLook): MeshPhongMaterial {
    const name = surface === "trim" ? surface : look.materials[surface];
    const key = `${surface} ${name}`;
    let material = this.#surfaces.get(key);
    if (!material) {
      material = surfaceMaterial(name === "trim" ? undefined : this.#assets.materials.get(name), SURFACE_LOOKS[surface], this.#shading);
      this.#surfaces.set(key, material);
    }
    return material;
  }

  #hangLamps(map: Map3d, look: MapLook): void {
    const [model, places] = [this.#assets.props.get("lamp"), lampPlaces(map, look)];
    if (!model || places.length === 0) return;
    model.updateMatrixWorld(true);
    for (const part of meshesOf(model)) {
      const lamps = new InstancedMesh(part.geometry as BufferGeometry, part.material, places.length);
      places.forEach(({ x, y, z, yaw }, i) => {
        scratch.matrix.compose(scratch.position.set(x, y, z), scratch.turn.setFromAxisAngle(UP, yaw), scratch.size.set(1, 1, 1));
        lamps.setMatrixAt(i, scratch.matrix.multiply(part.matrixWorld));
      });
      lamps.frustumCulled = false;
      this.#ground.add(lamps);
    }
  }

  /** What guns and gear reflect: the whole sky, and the ground. */
  #lightFrom(ground: number, horizon: number): void {
    const around = new Scene();
    const dome = sky(this.#assets.sky);
    if (!this.#assets.sky) paintSky(dome, { top: 0x4f7fb8, horizon });
    const floor = new Mesh(new CircleGeometry(SKY_RADIUS, 24).rotateX(-Math.PI / 2).translate(0, -200, 0), new MeshBasicMaterial({ color: new Color(ground).multiplyScalar(0.42) }));
    around.add(dome, floor);
    const maker = new PMREMGenerator(this.#webgl);
    const { texture } = maker.fromScene(around, 0, 1, 2 * SKY_RADIUS);
    maker.dispose();
    disposeParts(dome);
    disposeParts(floor);
    this.#light = texture;
    for (const scene of [this.#scene, this.#handScene]) scene.environment = texture;
    this.#scene.environmentIntensity = 0.75;
    this.#handScene.environmentIntensity = 1.1;
  }

  /** In the order of the map's list. */
  drawDoors(doors: ReadonlyArray<{ readonly open: boolean }>, elapsedMs: number): void {
    this.#doors.forEach((door, i) => door.update(doors[i]?.open ?? true, elapsedMs));
  }

  lookFrom(view: View): void {
    const { feet, look: { yaw, pitch }, zoom } = view;
    this.#view = view;
    if (zoom !== this.#zoom) {
      this.#zoom = zoom;
      this.#camera.zoom = zoom;
      this.#camera.updateProjectionMatrix();
    }
    this.#camera.position.set(feet.x, feet.y + EYE_HEIGHT, feet.z);
    // A Three.js camera looks along -z, and turns the other way round.
    this.#camera.rotation.set(pitch, -yaw - Math.PI / 2, 0);
    this.#sky.position.copy(this.#camera.position);
    this.#camera.updateMatrixWorld();
    this.#inView.setFromProjectionMatrix(scratch.matrix.multiplyMatrices(this.#camera.projectionMatrix, this.#camera.matrixWorldInverse));
  }

  /**
   * Compiles every shader and draws everything once while the player is still connecting: the
   * first gun, pickup or impact in a match would stop the picture otherwise. The samples stay in
   * the scene, hidden, because Three.js drops a shader with the last material that uses it.
   */
  async #warmUp(): Promise<void> {
    // Messages of the match get their turn in between.
    const pause = () => new Promise((resolve) => setTimeout(resolve));
    const somebody: DrawnPlayer3d = { name: "", alive: true, weapon: "pistol", x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
    const nobody = new PlayerModel("", somebody, this.#assets, undefined);
    // With fire from the barrel.
    nobody.shoot(0);
    nobody.update(somebody, 0, true);
    const pickups = (["health", "ammo"] as const).map((kind) => new PickupModel(kind, this.#assets).root);
    const guns = (Object.keys(GUN_SHAPES) as GunId[]).map((weapon) => gunModel(this.#assets, weapon));
    const dust = new Sprite(new SpriteMaterial({ map: this.#dust, depthWrite: false }));
    const walls = [lookOf({ id: "" } as Map3d), lookOf({ id: "citadel-01" } as Map3d)].flatMap((look) => SURFACES.map((surface) => this.#surfaceOf(surface, look)));
    const blocks = [...walls, this.#doorMetal].map((material) => {
      const block = new Mesh(solidGeometry({ kind: "wall", min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } }), material);
      block.geometry.setAttribute("color", block.geometry.getAttribute("normal"));
      block.receiveShadow = block.castShadow = true;
      return block;
    });
    const lamp = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());
    const model = this.#assets.props.get("lamp");
    const lamps = model ? meshesOf(model).map(({ geometry, material }) => new InstancedMesh(geometry as BufferGeometry, material, 1)) : [];
    const samples = new HideableGroup().add(new Mesh(new BoxGeometry(1, 1, 1), this.#outline), nobody.root, ...pickups, ...guns, dust, ...blocks, lamp, ...lamps);
    samples.traverse((object) => (object.frustumCulled = false));
    samples.visible = false;
    this.#scene.fog = new Fog(0xffffff, 1100, 6500);
    this.#scene.add(samples);
    for (const { color, relief } of this.#assets.materials.values()) {
      for (const texture of [color, relief]) this.#webgl.initTexture(texture);
      await pause();
    }
    this.#ownShotAt = 0;
    for (const weapon of Object.keys(GUN_SHAPES) as GunId[]) {
      this.drawOwnGun({ weapon, reload: undefined }, 0);
      await this.#webgl.compileAsync(this.#handScene, this.#handCamera);
      this.#webgl.render(this.#handScene, this.#handCamera);
    }
    this.#ownShotAt = -Infinity;
    this.drawOwnGun(undefined, 0);
    await this.#webgl.compileAsync(this.#scene, this.#camera);
    // Only with the first drawing do shapes and pictures get to the graphics card, and many a driver only then finishes the shader.
    samples.visible = true;
    for (const sample of samples.children) sample.visible = false;
    for (const many of [this.#tracers, this.#marks]) many.count = 1;
    for (const sample of samples.children) {
      sample.visible = true;
      this.#webgl.shadowMap.needsUpdate = true;
      this.#webgl.render(this.#scene, this.#camera);
      sample.visible = false;
      await pause();
    }
    for (const many of [this.#tracers, this.#marks]) many.count = 0;
    samples.visible = false;
  }

  /** The own gun. Undefined: none, for somebody who is out. */
  drawOwnGun(gun: OwnGun | undefined, nowMs: number): void {
    this.#hand.visible = gun !== undefined;
    if (this.#arms) this.#arms.root.visible = gun !== undefined;
    if (!gun) return;
    const { weapon, reload } = gun;
    if (weapon !== this.#handWeapon) {
      if (this.#handWeapon) this.#handGuns.get(this.#handWeapon)?.removeFromParent();
      const model = this.#handGuns.get(weapon) ?? ownGunModel(this.#assets, weapon);
      this.#handGuns.set(weapon, model);
      this.#hand.add(model);
      this.#handWeapon = weapon;
      const { x, y, z } = GUN_SHAPES[weapon].muzzle;
      this.#handFlash.position.set(x + 1, y, z);
    }
    const kick = kickAt(this.#ownShotAt, nowMs);
    // Down and up again while the magazine is changed.
    const lowered = reload === undefined ? 0 : Math.sin(Math.PI * Math.min(1, Math.max(0, reload)));
    const { yaw, pitch, step, walking } = this.#swayed(nowMs);
    this.#hand.position.set(GRIP.right + 0.5 * walking * Math.sin(step) - 9 * yaw, GRIP.up - 9 * lowered - 0.45 * walking * Math.abs(Math.cos(step)) - 7 * pitch, -GRIP.ahead + GUN_KICKS[weapon] * kick);
    // From +x to where the camera looks, which is -z.
    this.#hand.rotation.set(0.35 * lowered, Math.PI / 2 + 0.5 * yaw, 0.016 * kick * GUN_KICKS[weapon] - 0.5 * lowered + 0.4 * pitch, "YXZ");
    if (nowMs - this.#ownShotAt >= MUZZLE_MS) this.#handFlash.rotation.x = nowMs % 6;
    this.#handFlash.visible = nowMs - this.#ownShotAt < MUZZLE_MS;
    this.#arms?.hold(this.#hand, weapon);
  }

  /** A gun is heavy: it follows the view a little later, and swings with every step. */
  #swayed(nowMs: number) {
    const [view, last, sway] = [this.#view, this.#lastView, this.#sway];
    const elapsedS = Math.min(0.1, Math.max(0.001, (nowMs - sway.lastMs) / 1000));
    this.#lastView = view;
    sway.lastMs = nowMs;
    if (!view || !last) return sway;
    const turned = Math.atan2(Math.sin(view.look.yaw - last.look.yaw), Math.cos(view.look.yaw - last.look.yaw));
    const left = Math.exp(-elapsedS * 11);
    const within = (value: number) => Math.min(0.12, Math.max(-0.12, value));
    sway.yaw = within((sway.yaw + 0.3 * turned) * left);
    sway.pitch = within((sway.pitch + 0.3 * (view.look.pitch - last.look.pitch)) * left);
    const speed = Math.hypot(view.feet.x - last.feet.x, view.feet.z - last.feet.z) / elapsedS;
    const isInAir = Math.abs(view.feet.y - last.feet.y) / elapsedS > 160;
    sway.walking += ((isInAir ? 0 : Math.min(1, speed / 300)) - sway.walking) * Math.min(1, 9 * elapsedS);
    sway.step += elapsedS * 9.5 * sway.walking;
    return sway;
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
        model = new PlayerModel(id, player, this.#assets, this.#map);
        this.#players.set(id, model);
        this.#scene.add(model.root);
      }
      model.update(player, nowMs, this.#isInView(player));
    }
  }

  /** Whether any of somebody at these feet may be in the picture: their body, gun, name or shadow. A pickup is smaller. */
  #isInView({ x, y, z }: Vec3): boolean {
    scratch.body.center.set(x, y + 45, z);
    return this.#inView.intersectsSphere(scratch.body);
  }

  /** The flash and the recoil of a gun. Without an id, the player's own. */
  gunshot(shooterId: string | undefined, nowMs: number): void {
    if (shooterId === undefined) this.#ownShotAt = nowMs;
    else this.#players.get(shooterId)?.shoot(nowMs);
  }

  /** What a shot leaves on screen: lines from the end of the gun, and a puff where they end. */
  shot({ shooterId, weapon, ends, impacts }: DrawnShot, muzzle: Vec3 | undefined, nowMs: number): void {
    const from = muzzle ?? this.#players.get(shooterId)?.muzzle;
    const { radius, impact } = BULLET_LOOKS[weapon];
    if (from) for (const to of ends) this.#flying.push({ from, to, width: radius * 0.3, startMs: nowMs });
    for (const { at, on } of impacts) this.puff(at, on === "player" ? COLORS.danger : DUST, on === "player" ? 4 : 2 + 0.42 * impact, nowMs);
  }

  puff(at: Vec3, color: number, size: number, nowMs: number): void {
    const sprite = new Sprite(new SpriteMaterial({ map: this.#dust, color, transparent: true, depthWrite: false, rotation: nowMs % 6 }));
    sprite.position.set(at.x, at.y, at.z);
    this.#scene.add(sprite);
    this.#puffs.push({ sprite, size, rises: color === DUST ? 9 : 2, startMs: nowMs });
  }

  /** The marks of shots on the walls. */
  drawMarks(marks: readonly Mark[]): void {
    if (marks === this.#marked) return;
    this.#marked = marks;
    this.#marks.count = Math.min(MAX_MARKS, marks.length);
    for (let i = 0; i < this.#marks.count; i++) {
      const { at, normal } = marks[i]!;
      // Just in front of the wall, or the two would flicker.
      const front = plus(at, times(normal, 0.3));
      scratch.turn.setFromUnitVectors(FRONT, scratch.direction.set(normal.x, normal.y, normal.z));
      this.#marks.setMatrixAt(i, scratch.matrix.compose(scratch.position.set(front.x, front.y, front.z), scratch.turn, scratch.size.set(1, 1, 1)));
    }
    this.#marks.instanceMatrix.needsUpdate = true;
  }

  #drawTracers(nowMs: number): void {
    this.#flying = this.#flying.filter(({ startMs }) => nowMs - startMs < TRACER_MS).slice(-MAX_TRACERS);
    this.#tracers.count = this.#flying.length;
    this.#tracers.visible = this.#flying.length > 0;
    if (!this.#tracers.visible) return;
    this.#flying.forEach(({ from, to, width, startMs }, i) => {
      const way = minus(to, from);
      const length = Math.max(1, lengthOf(way));
      const middle = plus(from, times(way, 0.5));
      const left = width * (1 - (nowMs - startMs) / TRACER_MS);
      scratch.turn.setFromUnitVectors(AHEAD, scratch.direction.set(way.x / length, way.y / length, way.z / length));
      this.#tracers.setMatrixAt(i, scratch.matrix.compose(scratch.position.set(middle.x, middle.y, middle.z), scratch.turn, scratch.size.set(length, left, left)));
    });
    this.#tracers.instanceMatrix.needsUpdate = true;
  }

  drawZone({ x, z, radius: now, nextRadius }: Arena3dStateSnapshot["zone"], nowMs: number): void {
    const radius = this.#zoneEdge.radiusAt(now, nowMs);
    this.#zone.visible = radius > 0;
    this.#zone.position.set(x, ZONE_HEIGHT / 2, z);
    this.#zone.scale.set(radius, ZONE_HEIGHT, radius);
    this.#nextZone.visible = nextRadius > 0;
    this.#nextZone.position.set(x, 2, z);
    this.#nextZone.scale.set(nextRadius, 4, nextRadius);
  }

  drawPickups(pickups: Arena3dStateSnapshot["pickups"], nowMs: number): void {
    for (const [id, model] of this.#pickups) {
      if (id in pickups) continue;
      model.dispose();
      this.#pickups.delete(id);
    }
    for (const [id, { kind, x, y, z }] of Object.entries(pickups)) {
      let model = this.#pickups.get(id);
      if (!model) {
        model = new PickupModel(kind === "health" ? "health" : "ammo", this.#assets);
        this.#pickups.set(id, model);
        this.#scene.add(model.root);
      }
      model.update({ x, y, z }, nowMs, this.#isInView({ x, y, z }));
    }
  }

  render(nowMs: number): void {
    this.#sharpness.frame(nowMs, this.#busyMs);
    this.#drawTracers(nowMs);
    for (const zone of [this.#zone, this.#nextZone]) zone.material.uniforms["time"]!.value = (nowMs / 1000) % 1000;
    this.#puffs = this.#puffs.filter(({ sprite, size, rises, startMs }) => {
      const age = (nowMs - startMs) / PUFF_MS;
      sprite.material.opacity = 0.85 * Math.max(0, 1 - age) ** 1.5;
      sprite.scale.setScalar(size * (0.7 + 2.2 * Math.sqrt(Math.max(0, age))));
      sprite.center.y = 0.5 - (0.05 * rises * age) / 2;
      if (age < 1) return true;
      sprite.material.dispose();
      sprite.removeFromParent();
      return false;
    });
    this.#webgl.clear();
    this.#webgl.render(this.#scene, this.#camera);
    if (this.#hand.visible) {
      this.#webgl.clearDepth();
      this.#webgl.render(this.#handScene, this.#handCamera);
    }
    this.#busyMs = performance.now() - this.#startedMs;
  }

  destroy(): void {
    lastSharpness = this.#sharpness.value;
    this.#room.dispose();
    for (const scene of [this.#scene, this.#handScene]) {
      scene.traverse((object) => {
        if (object instanceof Mesh) disposeParts(object);
        if (object instanceof Sprite) disposeLabel(object);
        if (object instanceof InstancedMesh || object instanceof DirectionalLight) object.dispose();
      });
    }
    this.#arms?.dispose();
    this.#dust.dispose();
    this.#light?.dispose();
    this.#shading.openness.value.dispose();
    this.#doorMetal.dispose();
    this.#outline.dispose();
    for (const material of this.#surfaces.values()) material.dispose();
    // The pictures stay loaded for the next match, which has a graphics context of its own.
    for (const { color, relief } of this.#assets.materials.values()) for (const texture of [color, relief]) texture.dispose();
    this.#assets.sky?.dispose();
    this.#webgl.dispose();
    // Browsers allow only a few at a time, and would otherwise free it much later.
    this.#webgl.forceContextLoss();
    this.canvas.remove();
  }
}

/** What comes off a wall. */
const DUST = 0xd8c8b0;
const UP = new Vector3(0, 1, 0);
const AHEAD = new Vector3(1, 0, 0);
/** The side that a flat circle shows. */
const FRONT = new Vector3(0, 0, 1);
/** Reused for every tracer of every frame. */
const scratch = { matrix: new Matrix4(), position: new Vector3(), direction: new Vector3(), size: new Vector3(), turn: new Quaternion(), body: new Sphere(new Vector3(), 110) };

/** Where the end of the player's own gun is, seen from `eye`: their shots seem to come from there. */
export function muzzleOf(eye: Vec3, look: Look, weapon: GunId): Vec3 {
  const { muzzle } = GUN_SHAPES[weapon];
  const right = { x: -Math.sin(look.yaw), y: 0, z: Math.cos(look.yaw) };
  return plus(eye, plus(times(directionOf(look), GRIP.ahead + muzzle.x), plus(times(right, GRIP.right), times(upOf(look), GRIP.up + muzzle.y))));
}

function muzzleOfOther({ yaw, pitch, weapon, ...feet }: DrawnPlayer3d): Vec3 {
  const { muzzle } = GUN_SHAPES[weapon];
  const hold = holdOf(weapon);
  const [ahead, right] = [{ x: Math.cos(yaw), y: 0, z: Math.sin(yaw) }, { x: -Math.sin(yaw), y: 0, z: Math.cos(yaw) }];
  const grip = plus(feet, plus({ x: 0, y: hold.up, z: 0 }, plus(times(ahead, hold.ahead), times(right, hold.right))));
  return plus(grip, plus(times(directionOf({ yaw, pitch }), muzzle.x), times(upOf({ yaw, pitch }), muzzle.y)));
}
const upOf = ({ yaw, pitch }: Look) => directionOf({ yaw, pitch: pitch + Math.PI / 2 });

/** 1 at the moment of a shot, and 0 once the gun is back in place. */
const kickAt = (shotAt: number, nowMs: number) => Math.max(0, 1 - (nowMs - shotAt) / KICK_MS);

/** A door, which sinks into the ground when it opens, and the lights of its switches. */
class DoorModel {
  readonly root = new Group();
  readonly #leaf: Mesh<BufferGeometry, MeshPhongMaterial>;
  readonly #height: number;
  readonly #lamp = new MeshBasicMaterial();
  readonly #switch = new BoxGeometry(5, 6, 9.4);
  readonly #housing = new BoxGeometry(10, 18, 8);
  readonly #steel = new MeshStandardMaterial({ color: 0x3a4148, roughness: 0.5, metalness: 0.6 });
  /** From 0, open, to 1, closed. */
  #shut = 0;

  constructor({ min, max, switches }: MapDoor, metal: MeshPhongMaterial) {
    this.#height = max.y - min.y;
    this.#leaf = new Mesh(solidGeometry({ kind: "wall", min, max }), metal);
    const white = new Float32Array(this.#leaf.geometry.getAttribute("position").count * 3).fill(0.8);
    this.#leaf.geometry.setAttribute("color", new BufferAttribute(white, 3));
    const uv = this.#leaf.geometry.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 100, uv.getY(i) / 100);
    this.#leaf.receiveShadow = true;
    this.root.add(this.#leaf);
    for (const { x, y, z } of switches) {
      const light = new Mesh(this.#switch, this.#lamp);
      light.position.set(x, y, z);
      const box = new Mesh(this.#housing, this.#steel);
      box.position.set(x, y, z);
      this.root.add(light, box);
    }
  }

  update(open: boolean, elapsedMs: number): void {
    const step = elapsedMs / DOOR_MS;
    this.#shut = open ? Math.max(0, this.#shut - step) : Math.min(1, this.#shut + step);
    this.#leaf.visible = this.#shut > 0;
    this.#leaf.position.y = -this.#height * (1 - this.#shut);
    this.#lamp.color.set(open ? SWITCH_COLORS.open : SWITCH_COLORS.closed);
  }

  /** The metal is shared with the map. */
  dispose(): void {
    this.root.removeFromParent();
    this.#leaf.geometry.dispose();
    for (const part of [this.#switch, this.#housing, this.#steel]) part.dispose();
    this.#lamp.dispose();
  }
}

class PlayerModel {
  readonly root = new HideableGroup();
  readonly #weapon: GunId;
  readonly #map: Map3d | undefined;
  readonly #figure: OperatorFigure | BoxFigure;
  /** Turns with them. */
  readonly #turning = new Group();
  /** The gun, which turns up and down with the aim as well. */
  readonly #arms = new Group();
  readonly #flash = flash();
  readonly #shadow = softShadow();
  readonly #label: Sprite;
  #shotAt = -Infinity;
  #last: { readonly at: Vec3; readonly ms: number } | undefined;
  /** How fast they move, in units a second, evened out. */
  #speed = { x: 0, z: 0 };
  /** The end of their gun, as last drawn. */
  muzzle: Vec3;

  constructor(id: string, player: DrawnPlayer3d, assets: Assets3d, map: Map3d | undefined) {
    const { name, weapon } = player;
    this.#weapon = weapon;
    this.#map = map;
    this.muzzle = muzzleOfOther(player);
    const color = colorOf(id);
    this.#figure = assets.operator ? new OperatorFigure(assets.operator, color) : new BoxFigure(color);
    const { x, y, z } = GUN_SHAPES[weapon].muzzle;
    this.#flash.position.set(x + 1, y, z);
    this.#arms.add(gunModel(assets, weapon), this.#flash);
    this.#label = nameLabel(name, `#${color.toString(16).padStart(6, "0")}`);
    this.#turning.add(this.#figure.root, this.#arms);
    this.root.add(this.#turning, this.#label, this.#shadow);
  }

  shoot(nowMs: number): void {
    this.#shotAt = nowMs;
    this.#flash.rotation.x = nowMs % 6;
  }

  /** Somebody out of view isn't posed, which is most of the work. */
  update(player: DrawnPlayer3d, nowMs: number, isInView: boolean): void {
    const { x, y, z, yaw, pitch, alive } = player;
    const elapsedS = this.#last ? Math.min(0.1, Math.max(0, (nowMs - this.#last.ms) / 1000)) : 0;
    this.#follow({ x, y, z }, nowMs, elapsedS);
    this.muzzle = muzzleOfOther(player);
    this.root.position.set(x, y, z);
    this.root.visible = isInView;
    this.#turning.rotation.y = -yaw;
    this.#flash.visible = alive && nowMs - this.#shotAt < MUZZLE_MS;
    this.#label.visible = alive;
    layOn(this.#shadow, this.#map?.solids ?? [], { x, y, z }, alive);
    if (!alive) {
      // Their gun lies next to them.
      this.#arms.position.set(10, 2, 26);
      this.#arms.rotation.set(Math.PI / 2, 0, 0);
      this.#figure.fall(elapsedS, elapsedS === 0);
      return;
    }
    if (!isInView) return;
    this.#arms.rotation.set(0, 0, pitch);
    const { ahead, up, right } = holdOf(this.#weapon);
    this.#arms.position.set(ahead - GUN_KICKS[this.#weapon] * kickAt(this.#shotAt, nowMs), up, right);
    const [cos, sin] = [Math.cos(yaw), Math.sin(yaw)];
    this.#turning.updateWorldMatrix(true, false);
    this.#figure.move(this.#speed.x * cos + this.#speed.z * sin, -this.#speed.x * sin + this.#speed.z * cos, pitch, GUN_SHAPES[this.#weapon].long, elapsedS);
    this.#figure.hold(this.#arms, this.#weapon);
  }

  #follow(at: Vec3, nowMs: number, elapsedS: number): void {
    if (this.#last && elapsedS > 0) {
      const [vx, vz] = [(at.x - this.#last.at.x) / elapsedS, (at.z - this.#last.at.z) / elapsedS];
      const share = Math.min(1, 14 * elapsedS);
      // Somebody who is put somewhere else doesn't run there.
      if (Math.hypot(vx, vz) < 1500) this.#speed = { x: this.#speed.x + (vx - this.#speed.x) * share, z: this.#speed.z + (vz - this.#speed.z) * share };
    }
    this.#last = { at, ms: nowMs };
  }

  dispose(): void {
    this.root.removeFromParent();
    this.#figure.dispose();
    for (const { geometry, material } of [this.#shadow, this.#flash]) {
      geometry.dispose();
      material.map?.dispose();
      material.dispose();
    }
    disposeLabel(this.#label);
  }
}

/** Puts a soft shadow on the ground below somebody. On a ramp it leans like the ramp. */
function layOn(shadow: Mesh<PlaneGeometry, MeshBasicMaterial>, solids: readonly MapSolid[], { x, y, z }: Vec3, alive: boolean): void {
  let ground = -Infinity;
  let [slopeX, slopeZ] = [0, 0];
  for (const solid of solids) {
    const { min, max } = solid;
    if (x < min.x || x > max.x || z < min.z || z > max.z) continue;
    let [top, dx, dz] = [max.y, 0, 0];
    if (solid.kind === "ramp") {
      const up = solid.rises.startsWith("+") ? 1 : -1;
      const alongX = solid.rises.endsWith("x");
      const steep = ((max.y - min.y) / (alongX ? max.x - min.x : max.z - min.z)) * up;
      top = (up > 0 ? min.y : max.y) + steep * (alongX ? x - min.x : z - min.z);
      [dx, dz] = alongX ? [steep, 0] : [0, steep];
    }
    if (top <= y + 6 && top > ground) [ground, slopeX, slopeZ] = [top, dx, dz];
  }
  const height = y - ground;
  shadow.visible = height < 160;
  if (!shadow.visible) return;
  shadow.position.y = -height + 0.5;
  shadow.quaternion.setFromUnitVectors(UP, scratch.direction.set(-slopeX, 1, -slopeZ).normalize());
  shadow.scale.setScalar((alive ? 1 : 1.5) * (1 - height / 320));
  shadow.material.opacity = 1 - height / 160;
}

/** Floats over a ring of light in its colour, so that it is seen from far away. */
class PickupModel {
  readonly root = new HideableGroup();
  readonly #item: Object3D;
  readonly #ring: Mesh<RingGeometry, MeshBasicMaterial>;
  readonly #isOwn: boolean;

  constructor(kind: "health" | "ammo", assets: Assets3d) {
    const color = kind === "health" ? COLORS.health : COLORS.cooldownReset;
    const model = assets.props.get(kind);
    this.#isOwn = model === undefined;
    this.#item = model?.clone() ?? new Mesh(kind === "health" ? healthGeometry() : ammoGeometry(), new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35 }));
    if (kind === "health") this.#item.rotation.z = 1.05;
    this.#ring = new Mesh(new RingGeometry(13, 16, 40).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false }));
    this.#ring.position.y = 0.8;
    const beam = new Mesh(new CircleGeometry(13, 40).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color, transparent: true, opacity: 0.22, depthWrite: false, toneMapped: false }));
    this.#ring.add(beam);
    const holder = new Group().add(this.#item);
    this.root.add(holder, this.#ring);
  }

  update({ x, y, z }: Vec3, nowMs: number, isInView: boolean): void {
    this.root.visible = isInView;
    if (!isInView) return;
    this.root.position.set(x, y, z);
    const holder = this.root.children[0]!;
    holder.position.y = 26 + 3 * Math.sin(nowMs / 500);
    holder.rotation.y = nowMs / 1100;
    this.#ring.scale.setScalar(1 + 0.06 * Math.sin(nowMs / 260));
  }

  dispose(): void {
    this.root.removeFromParent();
    disposeParts(this.#ring);
    disposeParts(this.#ring.children[0] as Mesh);
    if (this.#isOwn) disposeParts(this.#item as Mesh);
  }
}

function disposeParts({ geometry, material }: Mesh): void {
  geometry.dispose();
  for (const each of Array.isArray(material) ? material : [material]) each.dispose();
}
function disposeLabel({ material }: Sprite): void {
  // The geometry is the same for all sprites, and Three.js'.
  material.map?.dispose();
  material.dispose();
}

/** Lights the whole map, from corner to corner, always from the same side. */
function shineOn(light: DirectionalLight, { width, depth }: Map3d, color: number): void {
  const reach = Math.hypot(width, depth) / 2 + 50;
  const from = SUN.clone().setLength(reach + 900);
  light.color.set(color);
  light.position.set(width / 2, 0, depth / 2).add(from);
  light.target.position.set(width / 2, 0, depth / 2);
  Object.assign(light.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 50, far: 2 * reach + 1400 });
  light.shadow.camera.updateProjectionMatrix();
}

/** The sky around the camera: a picture of the half above the horizon, or colours. */
function sky(picture: Texture | undefined): Mesh<SphereGeometry, MeshBasicMaterial> {
  const material = new MeshBasicMaterial({ ...(picture ? { map: picture } : { vertexColors: true }), side: BackSide, depthWrite: false, fog: false, toneMapped: false });
  const mesh = new Mesh(new SphereGeometry(SKY_RADIUS, 48, 24, 0, 2 * Math.PI, 0, picture ? SKY_PART * Math.PI : Math.PI), material);
  mesh.rotation.y = SKY_TURN;
  // After everything solid: most of it is behind a wall.
  mesh.renderOrder = 10;
  return mesh;
}

/** From the horizon's colour to a darker one above. */
function paintSky({ geometry }: Mesh<SphereGeometry>, { top, horizon }: MapLook["sky"]): void {
  const position = geometry.getAttribute("position");
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const height = position.getY(i) / SKY_RADIUS;
    new Color(top).lerp(new Color(horizon), height > 0 ? (1 - height) ** 3 : 1).toArray(colors, i * 3);
  }
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
}
