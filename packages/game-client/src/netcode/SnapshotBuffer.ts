import type { PlayerStateSnapshot } from "@pragyan0000/arena-protocol";

/** Snapshots kept: 2 s at 20 per second, twice the longest interpolation delay. */
const MAX_SNAPSHOTS = 40;
/** Without newer data a player goes on in a straight line for this long, and then stops (SRS §7.5). */
export const MAX_EXTRAPOLATION_TICKS = 1;

export interface InterpolatedPlayers<Player = PlayerStateSnapshot> {
  /** The server tick that is drawn. It falls behind the one asked for when the buffer runs out. */
  readonly tick: number;
  readonly players: Readonly<Record<string, Player>>;
}

export interface Snapshot<Player> {
  readonly serverTick: number;
  readonly players: Readonly<Record<string, Player>>;
}

/** The last states received, for drawing the other players a moment in the past (F3-T01 to F3-T03). How a player moves depends on the mode. */
export abstract class InterpolationBuffer<Player> {
  #snapshots: Array<Snapshot<Player>> = [];
  #running = true;
  /** Times the buffer ran out while drawing. One long gap counts once. */
  underruns = 0;

  /** `t` of the way from one snapshot to the next. HP and the like are still `a`'s: they have not changed yet. */
  protected abstract between(a: Player, b: Player, t: number): Player;
  /** So many ticks on in a straight line. */
  protected abstract onward(player: Player, ticks: number): Player;

  push(snapshot: Snapshot<Player>): void {
    const newest = this.#snapshots.at(-1);
    if (newest && snapshot.serverTick <= newest.serverTick) return;
    this.#snapshots.push(snapshot);
    if (this.#snapshots.length > MAX_SNAPSHOTS) this.#snapshots.shift();
  }

  /** Ticks of data that are left after `tick`. Negative when the buffer has run out. */
  depthAt(tick: number): number {
    const newest = this.#snapshots.at(-1);
    return newest ? newest.serverTick - tick : 0;
  }

  /** Everyone at `tick`, between the two snapshots around it. */
  sample(tick: number): InterpolatedPlayers<Player> {
    const newest = this.#snapshots.at(-1);
    if (!newest) return { tick: 0, players: {} };

    if (tick > newest.serverTick) {
      if (this.#running) this.underruns++;
      this.#running = false;
      const ahead = Math.min(tick - newest.serverTick, MAX_EXTRAPOLATION_TICKS);
      return { tick: newest.serverTick + ahead, players: mapPlayers(newest.players, (p) => this.onward(p, ahead)) };
    }
    this.#running = true;

    const next = this.#snapshots.findIndex(({ serverTick }) => serverTick >= tick);
    const to = this.#snapshots[next]!;
    const from = this.#snapshots[next - 1];
    if (!from) return { tick: to.serverTick, players: to.players };
    const t = (tick - from.serverTick) / (to.serverTick - from.serverTick);
    return {
      tick,
      players: mapPlayers(from.players, (a, id) => {
        const b = to.players[id];
        return b ? this.between(a, b, t) : a;
      }),
    };
  }

  clear(): void {
    this.#snapshots = [];
    this.#running = true;
  }
}

/** Classic's players. */
export class SnapshotBuffer extends InterpolationBuffer<PlayerStateSnapshot> {
  protected override between(a: PlayerStateSnapshot, b: PlayerStateSnapshot, t: number): PlayerStateSnapshot {
    return { ...a, x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), aim: lerpAngle(a.aim, b.aim, t) };
  }
  protected override onward(p: PlayerStateSnapshot, ticks: number): PlayerStateSnapshot {
    return { ...p, x: p.x + p.vx * ticks, y: p.y + p.vy * ticks };
  }
}

function mapPlayers<Player>(players: Readonly<Record<string, Player>>, map: (player: Player, id: string) => Player): Record<string, Player> {
  return Object.fromEntries(Object.entries(players).map(([id, player]) => [id, map(player, id)]));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** The short way round, with the result in [-π, π]. */
export function lerpAngle(a: number, b: number, t: number): number {
  const turn = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  const angle = a + turn * t;
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}
