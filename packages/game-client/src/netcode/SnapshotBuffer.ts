import type { ArenaStateSnapshot, PlayerStateSnapshot } from "@pragyan0000/arena-protocol";

/** Snapshots kept: 2 s at 20 per second, twice the longest interpolation delay. */
const MAX_SNAPSHOTS = 40;
/** Without newer data a player goes on in a straight line for this long, and then stops (SRS §7.5). */
export const MAX_EXTRAPOLATION_TICKS = 1;

export interface InterpolatedPlayers {
  /** The server tick that is drawn. It falls behind the one asked for when the buffer runs out. */
  readonly tick: number;
  readonly players: Readonly<Record<string, PlayerStateSnapshot>>;
}

/** The last states received, for drawing the other players a moment in the past (F3-T01 to F3-T03). */
export class SnapshotBuffer {
  #snapshots: Array<Pick<ArenaStateSnapshot, "serverTick" | "players">> = [];
  #running = true;
  /** Times the buffer ran out while drawing. One long gap counts once. */
  underruns = 0;

  push(snapshot: Pick<ArenaStateSnapshot, "serverTick" | "players">): void {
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
  sample(tick: number): InterpolatedPlayers {
    const newest = this.#snapshots.at(-1);
    if (!newest) return { tick: 0, players: {} };

    if (tick > newest.serverTick) {
      if (this.#running) this.underruns++;
      this.#running = false;
      const ahead = Math.min(tick - newest.serverTick, MAX_EXTRAPOLATION_TICKS);
      return { tick: newest.serverTick + ahead, players: mapPlayers(newest.players, (p) => ({ ...p, x: p.x + p.vx * ahead, y: p.y + p.vy * ahead })) };
    }
    this.#running = true;

    const next = this.#snapshots.findIndex(({ serverTick }) => serverTick >= tick);
    const to = this.#snapshots[next]!;
    const from = this.#snapshots[next - 1];
    if (!from) return { tick: to.serverTick, players: to.players };
    const t = (tick - from.serverTick) / (to.serverTick - from.serverTick);
    return {
      tick,
      // HP, shield and the rest are the older snapshot's: they have not changed yet at this tick.
      players: mapPlayers(from.players, (a, id) => {
        const b = to.players[id];
        return b ? { ...a, x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), aim: lerpAngle(a.aim, b.aim, t) } : a;
      }),
    };
  }

  clear(): void {
    this.#snapshots = [];
    this.#running = true;
  }
}

function mapPlayers(
  players: Readonly<Record<string, PlayerStateSnapshot>>,
  map: (player: PlayerStateSnapshot, id: string) => PlayerStateSnapshot,
): Record<string, PlayerStateSnapshot> {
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
