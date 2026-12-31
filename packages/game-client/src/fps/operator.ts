/**
 * The people of the 3D mode: one rigged model, in everybody's own colour. Their legs follow
 * how they move, and both hands hold the gun, which points where the server says. The head
 * is kept where shots hit it, whatever the legs do.
 */
import { HEAD_RADIUS, PLAYER_HEIGHT, type GunId } from "@pragyan0000/arena-game-core";
import type {
  MeshStandardMaterial} from "three";
import {
  AnimationMixer,
  type AnimationAction,
  type Bone,
  BufferGeometry,
  Color,
  Group,
  LoopOnce,
  type Material,
  type Object3D,
  Quaternion,
  SkinnedMesh,
  Vector3,
} from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import type { Operator } from "./assets.js";
import { GUN_SHAPES } from "./guns.js";

/** Of the model, in metres. */
const HEIGHT = 1.83;
const SCALE = PLAYER_HEIGHT / HEIGHT;
/** Where the model's feet and the top of its head are in the numbers of its file, in which z is up. */
type Range = readonly [low: number, high: number];
/** Units a second at which the running clips look right. */
const RUN_SPEED = 300;
const BLEND_PER_SECOND = 9;
/** From the wrist to the middle of the closed hand. */
const PALM = 4.2;

type Move = "Idle_Gun_Pointing" | "Run" | "Run_Back" | "Run_Left" | "Run_Right";
const MOVES: readonly Move[] = ["Idle_Gun_Pointing", "Run", "Run_Back", "Run_Left", "Run_Right"];

interface Arm {
  readonly upper: Bone;
  readonly lower: Bone;
  readonly wrist: Bone;
}

/** The model with its bones, for whoever poses it. */
class Rig {
  /** Looks along +x, like everything here. */
  readonly root = new Group();
  readonly model: Object3D;
  readonly skins: SkinnedMesh[] = [];
  readonly right: Arm;
  readonly left: Arm;
  readonly head: Bone;
  readonly chest: Bone;
  /** How the wrists are turned when the gun points along the model's +z. */
  readonly #rightHold = new Quaternion();
  readonly #leftHold = new Quaternion();
  readonly #fingers: Array<readonly [Bone, Quaternion]> = [];

  constructor(operator: Operator, mixerOf: (model: Object3D) => AnimationMixer) {
    this.model = clone(operator.scene);
    this.model.scale.setScalar(SCALE);
    this.model.rotation.y = Math.PI / 2;
    this.root.add(this.model);
    this.model.traverse((object) => {
      if (object instanceof SkinnedMesh) this.skins.push(object);
    });
    const [{ skeleton }] = this.skins as [SkinnedMesh];
    for (const skin of this.skins) {
      skin.frustumCulled = false;
      // The parts of the model hang on the same bones. The copy has them once for each part, and they would be worked out as often.
      skin.bind(skeleton, skin.bindMatrix);
    }
    this.right = this.#arm("R");
    this.left = this.#arm("L");
    this.head = this.#bone("Head");
    this.chest = this.#bone("Chest");
    // The aiming pose shows how a hand holds a grip. The other hand does the same, mirrored.
    const mixer = mixerOf(this.model);
    const aim = mixer.clipAction(operator.clips.find(({ name }) => name === "Idle_Gun_Pointing")!);
    aim.play();
    mixer.setTime(0);
    this.root.updateMatrixWorld(true);
    const toModel = this.model.getWorldQuaternion(new Quaternion()).invert();
    this.right.wrist.getWorldQuaternion(this.#rightHold).premultiply(toModel);
    const { x, y, z, w } = this.#rightHold;
    this.#leftHold.set(x, -y, -z, w);
    aim.stop();
    // Runners make fists. A hand on a gun is a little more open, and a finger is at the trigger.
    const straight = new Map<Bone, Quaternion>();
    for (const bone of this.#fingersOf("R")) straight.set(bone, bone.quaternion.clone());
    const run = mixer.clipAction(operator.clips.find(({ name }) => name === "Run")!);
    run.play();
    mixer.setTime(0);
    for (const [bone, open] of straight) {
      const name = bone.name.slice(0, -1);
      const bent = (part: number) => open.clone().slerp(bone.quaternion, part);
      const other = bent(0.66);
      this.#fingers.push([bone, bent(name.startsWith("Index") ? 0.42 : 0.78)], [this.#bone(`${name}L`), new Quaternion(other.x, -other.y, -other.z, other.w)]);
    }
    run.stop();
  }

  #fingersOf(side: "L" | "R"): Bone[] {
    const fingers: Bone[] = [];
    this.model.traverse((object) => {
      if (new RegExp(`^(Index|Middle|Ring|Pinky|Thumb)\\d${side}$`).test(object.name)) fingers.push(object as Bone);
    });
    return fingers;
  }
  #bone(name: string): Bone {
    const bone = this.model.getObjectByName(name);
    if (!bone) throw new Error(`The operator has no bone ${name}`);
    return bone as Bone;
  }
  #arm = (side: "L" | "R"): Arm => ({ upper: this.#bone(`UpperArm${side}`), lower: this.#bone(`LowerArm${side}`), wrist: this.#bone(`Wrist${side}`) });

  /** Puts both hands on the gun, wherever it is. */
  hold(gun: Object3D, weapon: GunId): void {
    for (const object of [gun, this.right.wrist, this.left.wrist]) object.updateWorldMatrix(true, false);
    worldTurnOf(gun, temp.gun);
    const { support, long } = GUN_SHAPES[weapon];
    const ahead = temp.ahead.set(1, 0, 0).applyQuaternion(temp.gun);
    // The gun looks along +x, and the model along +z.
    const turn = temp.turn.copy(temp.gun).multiply(QUARTER);
    const down = temp.down.set(0, -1, 0).applyQuaternion(temp.gun);
    const side = temp.side.set(0, 0, 1).applyQuaternion(temp.gun);

    const wrist = temp.wrist.set(0, -0.6, 0).applyMatrix4(gun.matrixWorld).addScaledVector(ahead, -PALM);
    reach(this.right, wrist, temp.hold.copy(turn).multiply(this.#rightHold), temp.pole.copy(down).addScaledVector(side, 0.55));

    wrist.set(support.x, support.y, support.z).applyMatrix4(gun.matrixWorld);
    temp.hold.copy(turn);
    if (long) {
      // From below and from the left, with the palm up.
      temp.hold.multiply(temp.roll.setFromAxisAngle(FORWARD, -1.25)).multiply(temp.tilt.setFromAxisAngle(UPWARD, -0.35));
      wrist.addScaledVector(ahead, -PALM * 0.8).addScaledVector(down, 2.6).addScaledVector(side, -1.6);
    } else wrist.addScaledVector(ahead, -PALM * 0.85).addScaledVector(side, -1.6);
    reach(this.left, wrist, temp.hold.multiply(this.#leftHold), temp.pole.copy(down).addScaledVector(side, -0.55));
    for (const [finger, bent] of this.#fingers) finger.quaternion.copy(bent);
  }

  /** The materials are this one's own, so that its colour is. */
  paint(color: number): void {
    const range: [number, number] = [Infinity, -Infinity];
    for (const { geometry } of this.skins) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!;
      [range[0], range[1]] = [Math.min(range[0], min.z), Math.max(range[1], max.z)];
    }
    for (const skin of this.skins) {
      skin.material = (skin.material as MeshStandardMaterial).clone();
      dress(skin.material as MeshStandardMaterial, color, range);
    }
  }
  dispose(): void {
    this.root.removeFromParent();
    for (const { material, skeleton } of this.skins) {
      (material as Material).dispose();
      skeleton.dispose();
    }
  }
}

const QUARTER = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
const FORWARD = new Vector3(0, 0, 1);
const UPWARD = new Vector3(0, 1, 0);
const vectors = () => new Vector3();
const temp = {
  gun: new Quaternion(), turn: new Quaternion(), hold: new Quaternion(), roll: new Quaternion(), tilt: new Quaternion(), parent: new Quaternion(), swing: new Quaternion(), world: new Quaternion(),
  ahead: vectors(), down: vectors(), side: vectors(), wrist: vectors(), pole: vectors(),
  shoulder: vectors(), elbow: vectors(), hand: vectors(), way: vectors(), bend: vectors(), from: vectors(), to: vectors(), place: vectors(), size: vectors(),
} as const;

/*
 * A bone's world matrix is only worked out where the next step needs it. Three.js brings all of
 * them up to date afterwards, before it draws. With every turn it would do the fingers, too:
 * that was a quarter of the time of a whole frame.
 */

/** Bends an arm so that its wrist gets to `target`, with the elbow towards `pole`. Its bones must be up to date. */
function reach({ upper, lower, wrist }: Arm, target: Vector3, turned: Quaternion, pole: Vector3): void {
  const { shoulder, elbow, hand, way, bend } = temp;
  shoulder.setFromMatrixPosition(upper.matrixWorld);
  elbow.setFromMatrixPosition(lower.matrixWorld);
  hand.setFromMatrixPosition(wrist.matrixWorld);
  const [a, b] = [shoulder.distanceTo(elbow), elbow.distanceTo(hand)];
  way.subVectors(target, shoulder);
  const distance = Math.min(way.length(), (a + b) * 0.998);
  way.normalize();
  bend.copy(pole).addScaledVector(way, -pole.dot(way)).normalize();
  const along = (a * a + distance * distance - b * b) / (2 * distance);
  const aside = Math.sqrt(Math.max(0, a * a - along * along));
  const bent = temp.to.copy(shoulder).addScaledVector(way, along).addScaledVector(bend, aside);
  swing(upper, temp.from.subVectors(elbow, shoulder), bent.sub(shoulder));
  for (const bone of [lower, wrist]) bone.updateWorldMatrix(false, false);
  hand.setFromMatrixPosition(wrist.matrixWorld);
  elbow.setFromMatrixPosition(lower.matrixWorld);
  swing(lower, temp.from.subVectors(hand, elbow), temp.to.copy(shoulder).addScaledVector(way, distance).sub(elbow));
  wrist.quaternion.copy(worldTurnOf(wrist.parent!, temp.parent).invert().multiply(turned));
}

/** How far a shoulder comes forward behind a long gun, in radians. */
const LEAN = 0.62;

/** Turns a bone around an axis of the world. */
function turn(bone: Bone, axis: Vector3, angle: number): void {
  turnInWorld(bone, temp.swing.setFromAxisAngle(axis, angle));
}

/** Turns a bone, in the world, by as much as `from` is away from `to`. */
function swing(bone: Bone, from: Vector3, to: Vector3): void {
  turnInWorld(bone, temp.swing.setFromUnitVectors(from.normalize(), to.normalize()));
}

/** The bone and its parent must be up to date. Afterwards the bone is, and what hangs on it isn't. */
function turnInWorld(bone: Bone, by: Quaternion): void {
  const turned = worldTurnOf(bone, temp.world).premultiply(by);
  bone.quaternion.copy(worldTurnOf(bone.parent!, temp.parent).invert().multiply(turned));
  bone.updateWorldMatrix(false, false);
}

/** How an object that is up to date is turned in the world. */
function worldTurnOf(object: Object3D, into: Quaternion): Quaternion {
  object.matrixWorld.decompose(temp.place, into, temp.size);
  return into;
}

/** Their clothes in their colour, and what they wear over them in dark grey. */
function dress(material: MeshStandardMaterial, color: number, height: Range): void {
  material.metalness = 0;
  switch (material.name) {
    case "Swat":
      material.color.set(color).lerp(new Color(0x3c434c), 0.62).multiplyScalar(0.46);
      material.roughness = 0.88;
      break;
    case "Swat_Black":
      material.color.set(0x23272d);
      material.roughness = 0.6;
      break;
    case "Visor":
      material.color.set(0x0c1a26);
      material.roughness = 0.08;
      material.metalness = 0.5;
      break;
    default:
      material.color.set(0xc79a78);
      material.roughness = 0.6;
  }
  weave(material, height);
}

/** The model has no pattern of its own. This gives cloth and gear a fine one, laid out on the body. */
function weave(material: MeshStandardMaterial, [low, high]: Range): void {
  if (material.name === "Visor") return;
  const fine = material.name === "Swat" ? "1.0" : "0.45";
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vBody;\nuniform float bindSize;\nuniform float bindFeet;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvBody = vec3(position.xy * bindSize, (position.z - bindFeet) * bindSize);");
    Object.assign(shader.uniforms, { bindSize: { value: HEIGHT / (high - low) }, bindFeet: { value: low } });
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vBody;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float near = 1.0 - smoothstep(60.0, 260.0, vViewPosition.z);
        float thread = sin(vBody.x * 1050.0) * sin(vBody.y * 1050.0) * sin(vBody.z * 1050.0 + 1.0);
        float folds = sin(vBody.y * 25.0 + 2.0 * sin(vBody.x * 35.0)) * sin(vBody.z * 45.0 + 2.0 * sin(vBody.y * 20.0));
        diffuseColor.rgb *= 1.0 + ${fine} * (0.22 * near * thread + 0.14 * folds);
        // The mask is of the same cloth, but nobody's is pink.
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.022, 0.026, 0.031), smoothstep(1.5, 1.51, vBody.z));`,
      );
  };
  material.customProgramCacheKey = () => `woven ${fine}`;
}

/** Somebody else in the match. */
export class OperatorFigure {
  readonly root: Group;
  readonly #rig: Rig;
  readonly #mixer: AnimationMixer;
  readonly #actions: ReadonlyMap<Move, AnimationAction>;
  readonly #death: AnimationAction;
  #weights: Record<Move, number> = { Idle_Gun_Pointing: 1, Run: 0, Run_Back: 0, Run_Left: 0, Run_Right: 0 };
  #isDown = false;

  constructor(operator: Operator, color: number) {
    let mixer: AnimationMixer | undefined;
    this.#rig = new Rig(operator, (model) => (mixer = new AnimationMixer(model)));
    this.#mixer = mixer!;
    this.root = this.#rig.root;
    this.#rig.paint(color);
    const clip = (name: string) => this.#mixer.clipAction(operator.clips.find((each) => each.name === name)!);
    this.#actions = new Map(MOVES.map((move) => [move, clip(move)]));
    for (const [move, action] of this.#actions) action.setEffectiveWeight(this.#weights[move]).play();
    this.#death = clip("Death");
    this.#death.setLoop(LoopOnce, 1);
    this.#death.clampWhenFinished = true;
  }

  /** The world matrices of everything above `root` must be up to date. `ahead` and `aside` are how fast they move, in units a second, seen from where they look. */
  move(ahead: number, aside: number, pitch: number, isLong: boolean, elapsedS: number): void {
    if (this.#isDown) {
      this.#isDown = false;
      this.#death.stop();
      for (const action of this.#actions.values()) action.play();
    }
    const speed = Math.min(1, Math.hypot(ahead, aside) / RUN_SPEED);
    const [forward, sideways] = speed < 0.05 ? [0, 0] : [ahead / Math.hypot(ahead, aside), aside / Math.hypot(ahead, aside)];
    const wanted: Record<Move, number> = {
      Idle_Gun_Pointing: 1 - Math.min(1, speed * 1.6),
      Run: Math.max(0, forward) ** 2,
      Run_Back: Math.max(0, -forward) ** 2,
      Run_Right: Math.max(0, sideways) ** 2,
      Run_Left: Math.max(0, -sideways) ** 2,
    };
    const step = Math.min(1, BLEND_PER_SECOND * elapsedS);
    for (const [move, action] of this.#actions) {
      const target = move === "Idle_Gun_Pointing" ? wanted[move] : wanted[move] * Math.min(1, speed * 1.6);
      this.#weights[move] += (target - this.#weights[move]) * step;
      // Nobody sees the last hundredth, and a clip without any weight costs nothing.
      action.setEffectiveWeight(this.#weights[move] < 0.01 ? 0 : this.#weights[move]).setEffectiveTimeScale(move === "Idle_Gun_Pointing" ? 1 : 0.7 + 0.5 * speed);
    }
    this.#mixer.update(elapsedS);
    const { model, head, chest } = this.#rig;
    model.position.set(0, 0, 0);
    chest.updateWorldMatrix(true, false);
    // With a long gun the other shoulder comes forward, and the eyes stay ahead. They bend with the aim, too.
    const [across, upwards] = [new Vector3(0, 0, 1).transformDirection(this.root.matrixWorld), UPWARD];
    turn(chest, across, pitch * 0.35);
    if (isLong) turn(chest, upwards, -LEAN);
    head.updateWorldMatrix(true, false);
    if (isLong) turn(head, upwards, LEAN);
    // Where the head is hit is straight above the feet, at any moment of a stride.
    const top = this.root.worldToLocal(new Vector3().setFromMatrixPosition(head.matrixWorld));
    model.position.set(-top.x + HEAD_RADIUS * 0.1, 0, -top.z);
  }

  hold(gun: Object3D, weapon: GunId): void {
    this.#rig.hold(gun, weapon);
  }

  /** Falls once, and stays down. `atOnce` for somebody who was out already when they came into view. */
  fall(elapsedS: number, atOnce: boolean): void {
    if (!this.#isDown) {
      this.#isDown = true;
      for (const action of this.#actions.values()) action.stop();
      this.#rig.model.position.set(0, 0, 0);
      this.#death.reset().setEffectiveWeight(1).play();
      if (atOnce) this.#death.time = this.#death.getClip().duration;
    }
    this.#mixer.update(elapsedS);
  }

  dispose(): void {
    this.#mixer.stopAllAction();
    this.#rig.dispose();
  }
}

/** The player's own arms, as they see them. The rest of the body isn't drawn. */
export class OwnArms {
  readonly root: Group;
  readonly #rig: Rig;
  readonly #cut: BufferGeometry[] = [];
  readonly #straight: Quaternion;

  constructor(operator: Operator) {
    this.#rig = new Rig(operator, (model) => new AnimationMixer(model));
    this.root = this.#rig.root;
    this.#rig.paint(0x7f8b99);
    for (const skin of this.#rig.skins) {
      const isArm = skin.skeleton.bones.map(({ name }) => /^(UpperArm|LowerArm|Wrist|Index|Middle|Ring|Pinky|Thumb)/.test(name));
      skin.geometry = onlyWith(skin.geometry, isArm);
      this.#cut.push(skin.geometry);
    }
    // The camera looks along -z, and is where the eyes are: the shoulders are below and behind it.
    this.root.rotation.y = Math.PI / 2;
    this.root.position.set(1, -PLAYER_HEIGHT * 0.905, -5);
    this.#straight = this.#rig.chest.quaternion.clone();
  }

  hold(gun: Object3D, weapon: GunId): void {
    const { chest } = this.#rig;
    chest.quaternion.copy(this.#straight);
    chest.updateWorldMatrix(true, false);
    if (GUN_SHAPES[weapon].long) turn(chest, UPWARD, -LEAN);
    this.#rig.hold(gun, weapon);
  }
  dispose(): void {
    this.#rig.dispose();
    for (const geometry of this.#cut) geometry.dispose();
  }
}

/** The triangles that belong to these bones. The vertices are shared with the whole model. */
function onlyWith(geometry: BufferGeometry, bones: readonly boolean[]): BufferGeometry {
  const [joints, weights, index] = [geometry.getAttribute("skinIndex"), geometry.getAttribute("skinWeight"), geometry.getIndex()!];
  const belongs = (vertex: number) => {
    let sum = 0;
    for (let i = 0; i < 4; i++) if (bones[joints.getComponent(vertex, i)]) sum += weights.getComponent(vertex, i);
    return sum > 0.5;
  };
  const kept: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const corners = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    if (corners.every(belongs)) kept.push(...corners);
  }
  const cut = new BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) cut.setAttribute(name, attribute);
  return cut.setIndex(kept);
}
