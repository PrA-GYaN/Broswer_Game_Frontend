/**
 * The bullets on screen (F7-T02, F7-T03, SRS §7.9). The server only says where a bullet
 * starts and where it ends. In between it is drawn with game-core's own `bulletDistance`.
 *
 * - The player's own bullets fly from the frame the shot is predicted, by this browser's
 *   clock. When the server's start arrives, the bullet moves over to the server's path.
 *   If the server confirms the input without a bullet, it refused the shot, and the bullet goes.
 * - Everyone else's fly at the tick the other players are drawn at, so that they leave the
 *   gun on screen.
 *
 * Damage is never guessed: an impact is only shown when the server has sent it.
 */
import { ARENA_HEIGHT, ARENA_WIDTH, GUNS, PLAYER_RADIUS, TICK_MS, bulletDistance, type GunId } from "@pragyan0000/arena-game-core";
import type { BulletEnd, BulletStart } from "@pragyan0000/arena-protocol";

/** The step from where a bullet is drawn to where the server has it fades by half in this time. */
export const BLEND_HALF_LIFE_MS = 25;
/** On top of the round trip: how long an own bullet that touches somebody on screen waits for the server's word. */
export const VERDICT_MARGIN_MS = 100;

interface Point {
  readonly x: number;
  readonly y: number;
}

export interface OwnShot extends Point {
  /** Of the input that fired it. */
  readonly seq: number;
  readonly weapon: GunId;
  readonly aim: number;
}

export interface DrawnBullet extends Point {
  readonly weapon: GunId;
  readonly angle: number;
  /** How far it has flown, so that its trail doesn't begin behind the gun. */
  readonly flown: number;
}
export interface Impact extends Point {
  readonly weapon: GunId;
  readonly reason: "hit" | "blocked" | "wall";
  /** Fired by the player, or at them. */
  readonly concernsSelf: boolean;
}
/** Another player's gun going off. */
export interface RemoteGunshot {
  readonly shooterId: string;
  readonly weapon: GunId;
}
export interface BulletFrame {
  readonly bullets: readonly DrawnBullet[];
  readonly impacts: readonly Impact[];
  readonly gunshots: readonly RemoteGunshot[];
}

export interface FrameClock {
  readonly nowMs: number;
  /** The server tick the other players are drawn at. */
  readonly remoteTick: number;
  readonly rttMs: number;
}

/** A path, and how far the drawn bullet still is from it. */
interface Flight {
  readonly weapon: GunId;
  readonly origin: Point;
  readonly angle: number;
  readonly offset: { x: number; y: number };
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
  readonly start: BulletStart;
  /** When the player saw themselves fire it. Undefined for a bullet that is drawn at the other players' tick. */
  readonly firedMs: number | undefined;
  end: BulletEnd | undefined;
  /** Whether it has been drawn, or heard. */
  seen: boolean;
}

export class BulletTracks {
  #guesses: Guess[] = [];
  #tracks = new Map<number, Track>();
  #lastFrameMs: number | undefined;

  constructor(readonly selfId: string) {}

  /** The player's own shot, as predicted. The spread is up to the server, so a shotgun's bullets are fanned out evenly. */
  fire({ seq, weapon, x, y, aim }: OwnShot, nowMs: number): void {
    const { pellets, spread } = GUNS[weapon];
    for (let i = 0; i < pellets; i++) {
      const angle = pellets === 1 ? aim : aim + spread * ((2 * i) / (pellets - 1) - 1);
      this.#guesses.push({ seq, weapon, origin: { x, y }, angle, offset: { x: 0, y: 0 }, touchedMs: undefined, firedMs: nowMs });
    }
  }

  /** The bullets fired in one tick. They come before the state that confirms their inputs. */
  start(events: readonly BulletStart[], nowMs: number): void {
    // The server fires in the order of the inputs, and one shot a tick at most: this is the oldest one left.
    const seq = this.#guesses[0]?.seq;
    const shot = this.#guesses.filter((guess) => guess.seq === seq);
    this.#guesses = this.#guesses.filter((guess) => !shot.includes(guess));
    let answered = false;
    for (const event of events) {
      if (this.#tracks.has(event.id)) continue;
      const own = event.shooterId === this.selfId;
      const guess = own ? takeNearest(shot, event.angle) : undefined;
      answered ||= own;
      const flight = { weapon: event.weapon, origin: { x: event.x, y: event.y }, angle: event.angle };
      const offset = { x: 0, y: 0 };
      if (guess) {
        const age = (nowMs - guess.firedMs) / TICK_MS;
        const shown = pointAt(guess, age);
        const real = pointAt(flight, age);
        offset.x = shown.x + guess.offset.x - real.x;
        offset.y = shown.y + guess.offset.y - real.y;
      }
      this.#tracks.set(event.id, { ...flight, offset, touchedMs: guess?.touchedMs, start: event, firedMs: guess?.firedMs, end: undefined, seen: own });
    }
    if (!answered) this.#guesses.unshift(...shot);
  }

  end(events: readonly BulletEnd[]): void {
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

  /** Everything to draw now. `targets` are the other living players, where they are drawn. */
  frame({ nowMs, remoteTick, rttMs }: FrameClock, targets: readonly Point[]): BulletFrame {
    const fade = 0.5 ** ((nowMs - (this.#lastFrameMs ?? nowMs)) / BLEND_HALF_LIFE_MS);
    this.#lastFrameMs = nowMs;
    const bullets: DrawnBullet[] = [];
    const impacts: Impact[] = [];
    const gunshots = new Map<string, RemoteGunshot>();

    const draw = (flight: Flight, age: number, own: boolean) => {
      flight.offset.x *= fade;
      flight.offset.y *= fade;
      const at = pointAt(flight, age);
      const x = at.x + flight.offset.x;
      const y = at.y + flight.offset.y;
      // At its range or the arena's edge it is gone. Whether it hit something first is known when its end arrives.
      if (at.distance >= GUNS[flight.weapon].range || x < 0 || y < 0 || x > ARENA_WIDTH || y > ARENA_HEIGHT) return;
      if (own) {
        // It has reached somebody on screen. Hide it instead of letting it fly through them, until the
        // server has had time to say what happened. If it missed them there, it goes on.
        if (flight.touchedMs === undefined && targets.some((target) => Math.hypot(target.x - x, target.y - y) <= PLAYER_RADIUS)) flight.touchedMs = nowMs;
        if (flight.touchedMs !== undefined && nowMs - flight.touchedMs < rttMs + VERDICT_MARGIN_MS) return;
      }
      bullets.push({ weapon: flight.weapon, x, y, angle: flight.angle, flown: Math.hypot(x - flight.origin.x, y - flight.origin.y) });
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
        const at = pointAt(track, age);
        track.offset.x = start.x - at.x;
        track.offset.y = start.y - at.y;
      }
      if (end && age >= end.tick - tick + headStart) {
        this.#tracks.delete(id);
        const { reason, x, y, targetId } = end;
        if (reason !== "range" && reason !== "match_end") impacts.push({ x, y, weapon, reason, concernsSelf: shooterId === this.selfId || targetId === this.selfId });
      } else draw(track, age, firedMs !== undefined);
    }
    return { bullets, impacts, gunshots: [...gunshots.values()] };
  }
}

/** Where a bullet is after `age` ticks of flight. */
function pointAt({ weapon, origin, angle }: Pick<Flight, "weapon" | "origin" | "angle">, age: number): Point & { readonly distance: number } {
  const distance = bulletDistance(GUNS[weapon], age);
  return { x: origin.x + Math.cos(angle) * distance, y: origin.y + Math.sin(angle) * distance, distance };
}

/** Takes the guessed bullet out of the shot that flies most like the server's. */
function takeNearest(shot: Guess[], angle: number): Guess | undefined {
  const apart = (guess: Guess) => Math.abs(Math.atan2(Math.sin(guess.angle - angle), Math.cos(guess.angle - angle)));
  const nearest = shot.reduce<Guess | undefined>((best, guess) => (best && apart(best) <= apart(guess) ? best : guess), undefined);
  if (nearest) shot.splice(shot.indexOf(nearest), 1);
  return nearest;
}
