/**
 * The shots on screen in the 3D mode (F10-T03, F10-T05). A shot is over in the tick it is
 * fired, so there is nothing to follow: the server sends each one once, with where it ended.
 *
 * - The player's own shots are drawn in the frame of the click, along the path that
 *   game-core gives them here. Only the spread is a guess, because the server draws it. When the
 *   server's shot arrives, the marks move to where it really went. If the server confirms
 *   the input without a shot, it refused it, and the marks go.
 * - Everyone else's are drawn when the other players are, so that they leave the gun on screen.
 *
 * A hit is never guessed: a shot at somebody on screen ends there, and what it did is only
 * shown when the server has said so.
 */
import { SHOT_LENGTH, damageAt, eyeOf, firePellet, pelletsOf, trace, worldWithDoors, type DoorState, type GunId, type PlayerState3d, type Solids, type Target3d, type Vec3, type World3d } from "@pragyan0000/arena-game-core";
import type { Shot3dMsg } from "@pragyan0000/arena-protocol";
import { lengthOf, minus, plus, times } from "./vectors.js";

/** Marks on the walls, at most. The oldest go first. */
export const MAX_MARKS = 160;
const MARK_MS = 10_000;
/** A shot of somebody else that would be shown later than this, after a stall, isn't shown at all. */
const STALE_SHOT_TICKS = 10;

export interface OwnShot3d {
  /** Of the input that fired it. */
  readonly seq: number;
  /** The player right after that input, looking along it. */
  readonly shooter: PlayerState3d;
  /** The tick at which the server should fire it. */
  readonly tick: number;
}

/** Everything a shot leaves on screen, except its marks. */
export interface DrawnShot {
  readonly shooterId: string;
  readonly weapon: GunId;
  /** The end of each pellet. */
  readonly ends: readonly Vec3[];
  /** Where it has met something. A player only once the server has said so. */
  readonly impacts: ReadonlyArray<{ readonly at: Vec3; readonly on: "solid" | "player" }>;
}

/** What the server says about one of the player's own shots. */
export interface Verdict {
  /** Only if it wasn't drawn already. */
  readonly shot: DrawnShot | undefined;
  /** Where it hit somebody. */
  readonly hits: readonly Vec3[];
  /** HP it took, of everybody it hit. */
  readonly damage: number;
  readonly head: boolean;
}

export interface Mark {
  readonly at: Vec3;
  /** Away from the wall. */
  readonly normal: Vec3;
  readonly madeMs: number;
  /** The shot that made it: an own one that the server hasn't answered yet, or undefined. */
  readonly seq: number | undefined;
}

export class ShotTracks3d {
  readonly #world: World3d;
  /** Own shots the server hasn't answered yet. */
  #guesses: number[] = [];
  #waiting: Shot3dMsg[] = [];
  #marks: Mark[] = [];
  /** For the guessed spread. */
  #rng = { seed: 1 };

  constructor(
    world: World3d,
    readonly selfId: string,
  ) {
    this.#world = world;
  }

  /** Another list whenever one has come or gone, so that the renderer can tell. */
  get marks(): readonly Mark[] {
    return this.#marks;
  }

  /** The player's own shot, as predicted. `targets` are the feet of the other living players, where they are drawn. */
  fire({ seq, shooter, tick }: OwnShot3d, targets: readonly Target3d[], doors: readonly DoorState[], nowMs: number): DrawnShot {
    const { pellets, rng } = pelletsOf(shooter, tick, this.#rng);
    this.#rng = rng;
    const solids = this.#solids(doors);
    const from = eyeOf(shooter);
    const ends = pellets.map((direction) => firePellet(solids, shooter.weapon, from, direction, targets));
    this.#guesses.push(seq);
    this.#markEnds(solids, from, ends, seq, nowMs);
    return { shooterId: this.selfId, weapon: shooter.weapon, ends, impacts: ends.filter(({ hit }) => hit === "solid").map(({ x, y, z }) => ({ at: { x, y, z }, on: "solid" })) };
  }

  /**
   * The shots of one tick. They come before the state that confirms their inputs. `hpOf` is
   * the HP of a player before them. Returns the answers to the player's own.
   */
  receive(shots: readonly Shot3dMsg[], doors: readonly DoorState[], hpOf: (id: string) => number, nowMs: number): Verdict[] {
    const verdicts: Verdict[] = [];
    for (const shot of shots) {
      if (shot.shooterId !== this.selfId) {
        this.#waiting.push(shot);
        continue;
      }
      // The server fires in the order of the inputs, so this is the answer to the oldest one left.
      const seq = this.#guesses.shift();
      if (seq !== undefined) this.#marks = this.#marks.filter((mark) => mark.seq !== seq);
      this.#markEnds(this.#solids(doors), shot.from, shot.ends, undefined, nowMs);
      verdicts.push({ shot: seq === undefined ? drawn(shot) : undefined, ...this.#judge(shot, hpOf) });
    }
    return verdicts;
  }

  /** The server has applied the player's inputs up to `seq`. A shot it hasn't sent by now was refused. */
  confirm(seq: number): void {
    const refused = new Set(this.#guesses.filter((guess) => guess <= seq));
    if (refused.size === 0) return;
    this.#guesses = this.#guesses.filter((guess) => guess > seq);
    this.#marks = this.#marks.filter((mark) => mark.seq === undefined || !refused.has(mark.seq));
  }

  /** The shots of others that are to be seen by now, at the tick the other players are drawn at. Also lets old marks go. */
  due(remoteTick: number, doors: readonly DoorState[], nowMs: number): DrawnShot[] {
    if (this.#marks.length > 0 && nowMs - this.#marks[0]!.madeMs > MARK_MS) this.#marks = this.#marks.filter(({ madeMs }) => nowMs - madeMs <= MARK_MS);
    if (this.#waiting.length === 0) return [];
    const now = this.#waiting.filter(({ tick }) => tick <= remoteTick);
    this.#waiting = this.#waiting.filter(({ tick }) => tick > remoteTick);
    return now
      .filter(({ tick }) => remoteTick - tick <= STALE_SHOT_TICKS)
      .map((shot) => {
        this.#markEnds(this.#solids(doors), shot.from, shot.ends, undefined, nowMs);
        return drawn(shot);
      });
  }

  /** A door has moved, and the marks on it are gone. */
  clearMarksOn({ min, max }: { readonly min: Vec3; readonly max: Vec3 }): void {
    const on = ({ x, y, z }: Vec3) => x > min.x - 1 && x < max.x + 1 && y > min.y - 1 && y < max.y + 1 && z > min.z - 1 && z < max.z + 1;
    this.#marks = this.#marks.filter(({ at }) => !on(at));
  }

  /** After a reconnection: the answers to the last shots are lost. */
  clear(): void {
    this.#guesses = [];
    this.#waiting = [];
  }

  #solids(doors: readonly DoorState[]): Solids {
    return worldWithDoors(this.#world, doors).forPoints;
  }

  #markEnds(solids: Solids, from: Vec3, ends: Shot3dMsg["ends"], seq: number | undefined, madeMs: number): void {
    const made: Mark[] = [];
    for (const { x, y, z, hit, through } of ends) {
      const end = { x, y, z };
      for (const at of [...(through ? [through] : []), ...(hit === "solid" ? [end] : [])]) {
        const normal = normalAt(solids, from, at);
        if (normal) made.push({ at, normal, madeMs, seq });
      }
    }
    if (made.length > 0) this.#marks = [...this.#marks, ...made].slice(-MAX_MARKS);
  }

  #judge({ weapon, from, ends }: Shot3dMsg, hpOf: (id: string) => number): Omit<Verdict, "shot"> {
    const left = new Map<string, number>();
    const hits: Vec3[] = [];
    let [damage, head] = [0, false];
    for (const { x, y, z, targetId, part, through } of ends) {
      if (targetId === null || part === null) continue;
      const at = { x, y, z };
      hits.push(at);
      head ||= part === "head";
      const hp = left.get(targetId) ?? hpOf(targetId);
      const taken = Math.min(hp, damageAt(weapon, lengthOf(minus(at, from)), part, through !== null));
      left.set(targetId, hp - taken);
      damage += taken;
    }
    return { hits, damage, head };
  }
}

function drawn({ shooterId, weapon, ends }: Shot3dMsg): DrawnShot {
  return {
    shooterId,
    weapon,
    ends: ends.map(({ x, y, z }) => ({ x, y, z })),
    impacts: ends.flatMap(({ x, y, z, hit }) => (hit === "none" ? [] : [{ at: { x, y, z }, on: hit }])),
  };
}

/** Which way the surface faces that a shot from `from` has met at `at`. Undefined if there is none, such as a door that has opened since. */
function normalAt(solids: Solids, from: Vec3, at: Vec3): Vec3 | undefined {
  const way = minus(at, from);
  const length = lengthOf(way);
  if (length === 0 || length >= SHOT_LENGTH) return undefined;
  const ahead = times(way, 1 / length);
  return trace(solids, plus(at, times(ahead, -Math.min(2, length))), times(ahead, 4), 0)?.normal;
}
