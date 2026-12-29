import { FIRE_INTERVAL_TICKS, LASER_RANGE, PLAYER_RADIUS, TICK_RATE } from "@pragyan0000/arena-game-core";
import type { ArenaStateSnapshot } from "@pragyan0000/arena-protocol";

interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * How far a laser is drawn: to the first living player in its way, or its full
 * range. Only for show. Who is hit, and what it costs them, is up to the server.
 */
export function laserLength(origin: Point, aim: number, targets: Iterable<Point>): number {
  const dirX = Math.cos(aim);
  const dirY = Math.sin(aim);
  let length = LASER_RANGE;
  for (const target of targets) {
    const x = target.x - origin.x;
    const y = target.y - origin.y;
    const along = x * dirX + y * dirY;
    const aside = x * dirY - y * dirX;
    if (along < 0 || Math.abs(aside) > PLAYER_RADIUS) continue;
    length = Math.min(length, Math.max(0, along - Math.sqrt(PLAYER_RADIUS ** 2 - aside ** 2)));
  }
  return length;
}

export interface RemoteShot {
  readonly shooterId: string;
  /** The server tick the shot was fired at. */
  readonly tick: number;
  readonly aim: number;
}

/**
 * The laser shots other players fired between two states. The server only announces
 * the bullets of guns, but each shot moves its shooter's fireReadyAt to FIRE_INTERVAL_TICKS later.
 * (A cooldown pickup only ever moves it back.)
 */
export function shotsBetween(before: ArenaStateSnapshot | undefined, after: ArenaStateSnapshot, selfId: string): RemoteShot[] {
  if (!before) return [];
  const shots: RemoteShot[] = [];
  for (const [shooterId, player] of Object.entries(after.players)) {
    const previous = before.players[shooterId];
    if (shooterId === selfId || !previous || player.fireReadyAt <= previous.fireReadyAt || player.weapon !== "laser") continue;
    shots.push({ shooterId, tick: player.fireReadyAt - FIRE_INTERVAL_TICKS, aim: player.aim });
  }
  return shots;
}

/** The server's limits on lag compensation (SRS §7.6). It doesn't publish them, so they are repeated here. */
const MAX_REWIND_MS = 300;
const REWIND_MARGIN_TICKS = 2;

/**
 * How many ticks the server goes back to judge a shot, for the debug overlay. An
 * estimate: the server uses its own RTT measurement and doesn't send the result.
 */
export function estimateRewindTicks(shotTick: number, viewTick: number, rttMs: number, interpDelayMs: number): number {
  const toTicks = (ms: number) => (ms * TICK_RATE) / 1000;
  const limit = Math.floor(Math.min(toTicks(MAX_REWIND_MS), toTicks(rttMs + interpDelayMs) + REWIND_MARGIN_TICKS));
  return Math.min(Math.max(0, shotTick - viewTick), limit);
}
