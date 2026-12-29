/**
 * The bullets on screen in the 3D mode (F9-T03). They work as Classic's, which
 * ../netcode/BulletTracks.ts explains: the server sends starts and ends, the player's own
 * bullets fly from the frame they are fired, and everyone else's at the tick the other
 * players are drawn at. What is new is that they fall, and stop at the map, which the
 * client knows: no bullet is ever drawn behind a wall, however late its end arrives.
 */
import { GUNS_3D, PLAYER_HEIGHT, PLAYER_RADIUS, TICK_MS, bulletAt3d, trace, type GunId, type Vec3, type World3d } from "@pragyan0000/arena-game-core";
import type { BulletEnd3d, BulletStart3d } from "@pragyan0000/arena-protocol";
import { BLEND_HALF_LIFE_MS, VERDICT_MARGIN_MS, type FrameClock, type RemoteGunshot } from "../netcode/BulletTracks.js";
import type { Look } from "./look.js";
import { ZERO, directionOf, lengthOf, minus, plus, times } from "./vectors.js";

export interface OwnShot3d {
  /** Of the input that fired it. */
  readonly seq: number;
  readonly weapon: GunId;
  /** The eye, where the server lets bullets start. */
  readonly eye: Vec3;
  /** The end of the drawn gun, where they seem to start. */
  readonly muzzle: Vec3;
  readonly look: Look;
}

export interface DrawnBullet3d {
  readonly weapon: GunId;
  readonly at: Vec3;
  /** One unit in the direction it flies. */
  readonly direction: Vec3;
  /** How far it has flown, so that its trail doesn't begin behind the gun. */
  readonly flown: number;
}
export interface Impact3d {
  readonly weapon: GunId;
  readonly at: Vec3;
  readonly reason: "hit" | "wall";
  /** Fired by the player. */
  readonly own: boolean;
}
export interface BulletFrame3d {
  readonly bullets: readonly DrawnBullet3d[];
  readonly impacts: readonly Impact3d[];
  readonly gunshots: readonly RemoteGunshot[];
}

interface Velocity {
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
}
/** A path, and how far the drawn bullet still is from it. */
interface Flight {
  readonly weapon: GunId;
  readonly from: Vec3;
  readonly velocity: Velocity;
  /** Ticks until it meets the map or reaches its range. */
  readonly lasts: number;
  offset: Vec3;
  /** When an own bullet first touched somebody on screen. */
  touchedMs: number | undefined;
}
/** An own bullet the server hasn't sent yet. */
interface Guess extends Flight {
  readonly seq: number;
  readonly firedMs: number;
}
/** A bullet of the server. */
interface Track extends Flight {
  readonly start: BulletStart3d;
  /** When the player saw themselves fire it. Undefined for a bullet that is drawn at the other players' tick. */
  readonly firedMs: number | undefined;
  end: BulletEnd3d | undefined;
  /** Whether it has been drawn, or heard. */
  seen: boolean;
}

export class BulletTracks3d {
  readonly #world: World3d;
  #guesses: Guess[] = [];
  readonly #tracks = new Map<number, Track>();
  #lastFrameMs: number | undefined;

  constructor(
    world: World3d,
    readonly selfId: string,
  ) {
    this.#world = world;
  }

  /** The player's own shot, as predicted. The spread is up to the server, so a shotgun's bullets are laid out in a ring. */
  fire({ seq, weapon, eye, muzzle, look }: OwnShot3d, nowMs: number): void {
    const { pellets, spread, speed } = GUNS_3D[weapon];
    for (let i = 0; i < pellets; i++) {
      const turn = (2 * Math.PI * i) / pellets;
      const off = pellets === 1 ? 0 : spread * 0.6;
      const { x, y, z } = times(directionOf({ yaw: look.yaw + off * Math.cos(turn), pitch: look.pitch + off * Math.sin(turn) }), speed);
      this.#guesses.push({ seq, firedMs: nowMs, ...this.#flight(weapon, eye, { vx: x, vy: y, vz: z }), offset: minus(muzzle, eye) });
    }
  }

  /** The bullets fired in one tick. They come before the state that confirms their inputs. */
  start(events: readonly BulletStart3d[], nowMs: number): void {
    // The server fires in the order of the inputs, and one shot a tick at most: this is the oldest one left.
    const seq = this.#guesses[0]?.seq;
    const shot = this.#guesses.filter((guess) => guess.seq === seq);
    this.#guesses = this.#guesses.filter((guess) => guess.seq !== seq);
    let answered = false;
    for (const event of events) {
      if (this.#tracks.has(event.id)) continue;
      const own = event.shooterId === this.selfId;
      const guess = own ? takeNearest(shot, event) : undefined;
      answered ||= own;
      const flight = this.#flight(event.weapon, event, event);
      if (guess) {
        const age = (nowMs - guess.firedMs) / TICK_MS;
        flight.offset = minus(plus(pointAt(guess, age), guess.offset), pointAt(flight, age));
        flight.touchedMs = guess.touchedMs;
      }
      this.#tracks.set(event.id, { ...flight, start: event, firedMs: guess?.firedMs, end: undefined, seen: own });
    }
    if (!answered) this.#guesses.unshift(...shot);
  }

  end(events: readonly BulletEnd3d[]): void {
    for (const event of events) {
      const track = this.#tracks.get(event.id);
      if (track) track.end = event;
    }
  }

  /** The server has applied the player's inputs up to `seq`. A shot it hasn't sent by now was refused. */
  confirm(seq: number): void {
    this.#guesses = this.#guesses.filter((guess) => guess.seq > seq);
  }

  /** After a reconnection: ends may have been missed, and the server sends the bullets in flight again. */
  clear(): void {
    this.#guesses = [];
    this.#tracks.clear();
  }

  /** Everything to draw now. `targets` are the feet of the other living players, where they are drawn. */
  frame({ nowMs, remoteTick, rttMs }: FrameClock, targets: readonly Vec3[]): BulletFrame3d {
    const fade = 0.5 ** ((nowMs - (this.#lastFrameMs ?? nowMs)) / BLEND_HALF_LIFE_MS);
    this.#lastFrameMs = nowMs;
    const bullets: DrawnBullet3d[] = [];
    const impacts: Impact3d[] = [];
    const gunshots = new Map<string, RemoteGunshot>();

    const draw = (flight: Flight, age: number, own: boolean) => {
      flight.offset = times(flight.offset, fade);
      // It has met the map. What is seen there is drawn once the server says so.
      if (age >= flight.lasts) return;
      const on = pointAt(flight, age);
      const at = plus(on, flight.offset);
      if (own) {
        // It has reached somebody on screen: hide it until the server has had time to say what happened.
        if (flight.touchedMs === undefined && targets.some((feet) => touches(at, feet))) flight.touchedMs = nowMs;
        if (flight.touchedMs !== undefined && nowMs - flight.touchedMs < rttMs + VERDICT_MARGIN_MS) return;
      }
      const ahead = minus(pointAt(flight, age + 0.1), on);
      bullets.push({ weapon: flight.weapon, at, direction: times(ahead, 1 / lengthOf(ahead)), flown: lengthOf(minus(on, flight.from)) });
    };

    for (const guess of this.#guesses) draw(guess, (nowMs - guess.firedMs) / TICK_MS, true);
    for (const [id, track] of this.#tracks) {
      const { start, end, weapon, firedMs } = track;
      const { shooterId, tick, headStart } = start;
      if (firedMs === undefined && remoteTick < tick) continue; // as far as the player can see, nobody has fired yet
      const age = firedMs === undefined ? remoteTick - tick + headStart : (nowMs - firedMs) / TICK_MS;
      if (!track.seen) {
        track.seen = true;
        gunshots.set(shooterId, { shooterId, weapon });
        // It leaves the gun on screen, and catches up with its head start from there.
        track.offset = minus(start, pointAt(track, age));
      }
      if (end && age >= end.tick - tick + headStart) {
        this.#tracks.delete(id);
        const { reason, x, y, z } = end;
        if (reason === "hit" || reason === "wall") impacts.push({ at: { x, y, z }, weapon, reason, own: shooterId === this.selfId });
      } else draw(track, age, firedMs !== undefined);
    }
    return { bullets, impacts, gunshots: [...gunshots.values()] };
  }

  #flight(weapon: GunId, { x, y, z }: Vec3, { vx, vy, vz }: Velocity): Flight {
    const path = { weapon, from: { x, y, z }, velocity: { vx, vy, vz } };
    return { ...path, lasts: this.#ticksUntilEnd(path), offset: ZERO, touchedMs: undefined };
  }

  #ticksUntilEnd(path: Pick<Flight, "weapon" | "from" | "velocity">): number {
    const { range } = GUNS_3D[path.weapon];
    let at = path.from;
    let travelled = 0;
    for (let age = 0; ; age++) {
      const step = minus(pointAt(path, age + 1), at);
      const length = lengthOf(step);
      const part = Math.min(1, (range - travelled) / length);
      const wall = trace(this.#world.forPoints, at, step, 0);
      if (wall && wall.at <= part) return age + wall.at;
      if (part < 1) return age + part;
      at = plus(at, step);
      travelled += length;
    }
  }
}

function pointAt({ weapon, from, velocity }: Pick<Flight, "weapon" | "from" | "velocity">, age: number): Vec3 {
  return bulletAt3d(weapon, from, velocity, age);
}

/** Whether a point is in a player's body, which is an upright capsule. */
function touches(at: Vec3, feet: Vec3): boolean {
  const height = Math.min(feet.y + PLAYER_HEIGHT - PLAYER_RADIUS, Math.max(feet.y + PLAYER_RADIUS, at.y));
  return lengthOf(minus(at, { x: feet.x, y: height, z: feet.z })) <= PLAYER_RADIUS;
}

/** Takes the guessed bullet out of the shot that flies most like the server's. */
function takeNearest(shot: Guess[], { vx, vy, vz }: Velocity): Guess | undefined {
  const apart = ({ velocity: v }: Guess) => Math.hypot(v.vx - vx, v.vy - vy, v.vz - vz);
  const nearest = shot.reduce<Guess | undefined>((best, guess) => (best && apart(best) <= apart(guess) ? best : guess), undefined);
  if (nearest) shot.splice(shot.indexOf(nearest), 1);
  return nearest;
}
