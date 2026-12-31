import type { PlayerStateSnapshot } from "@pragyan0000/arena-protocol";

/** Snapshots kept: 2 s at 20 per second, twice the longest interpolation delay. */
const MAX_SNAPSHOTS = 40;
/** Without newer data a player goes on in a straight line for this long, and then stops (SRS §7.5). */
export const MAX_EXTRAPOLATION_TICKS = 1;
/**
 * In the game a player starts, stops and turns from one tick to the next, which looks like a
 * machine. So everyone is drawn in the middle of where they are from this long before the drawn
 * moment to this long after it. Somebody who runs straight on is exactly where they were then,
 * and at a corner they are at most 4 units off, or 8 where they turn back. A head measures 24.
 */
export const ROUNDING_TICKS = 1.5;

export interface InterpolatedPlayers<Player = PlayerStateSnapshot> {
  /** The server tick that is drawn. It falls behind the one asked for when the buffer runs out. */
  readonly tick: number;
  readonly players: Readonly<Record<string, Player>>;
}

/** Where a player is for a share of the time. */
export interface Part<Player> {
  readonly player: Player;
  readonly weight: number;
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
  /** `player`, in the middle of where they are in `parts`. The weights add up to 1. */
  protected abstract middleOf(player: Player, parts: ReadonlyArray<Part<Player>>): Player;

  push(snapshot: Snapshot<Player>): void {
    const newest = this.#snapshots.at(-1);
    if (newest && snapshot.serverTick <= newest.serverTick) return;
    this.#snapshots.push(snapshot);
    if (this.#snapshots.length > MAX_SNAPSHOTS) this.#snapshots.shift();
  }

  /** The tick of the last snapshot. */
  get newestTick(): number {
    return this.#snapshots.at(-1)?.serverTick ?? 0;
  }

  /** Everyone at `tick`, with the corners of their way rounded off. */
  sample(tick: number): InterpolatedPlayers<Player> {
    const exact = this.#at(tick);
    const oldest = this.#snapshots[0]?.serverTick ?? 0;
    // As much before as after, or somebody who runs straight on would be ahead or behind.
    const reach = Math.min(ROUNDING_TICKS, this.newestTick - tick, tick - oldest);
    if (reach < 0.05) return exact;
    const [from, to] = [tick - reach, tick + reach];
    // Between two snapshots everybody moves evenly, so the middle of each piece stands for all of it.
    const corners = [from, ...this.#snapshots.map(({ serverTick }) => serverTick).filter((at) => at > from && at < to), to];
    const pieces = corners.slice(1).map((end, i) => ({ players: this.#at((corners[i]! + end) / 2).players, weight: (end - corners[i]!) / (to - from) }));
    return {
      tick,
      players: mapPlayers(exact.players, (player, id) => {
        // Somebody who has just come wasn't there in every piece.
        const parts = pieces.flatMap(({ players, weight }) => (players[id] ? [{ player: players[id], weight }] : []));
        return parts.length === pieces.length ? this.middleOf(player, parts) : player;
      }),
    };
  }

  /** Everyone at `tick`, between the two snapshots around it. */
  #at(tick: number): InterpolatedPlayers<Player> {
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
  protected override middleOf(p: PlayerStateSnapshot, parts: ReadonlyArray<Part<PlayerStateSnapshot>>): PlayerStateSnapshot {
    const mean = (of: (player: PlayerStateSnapshot) => number) => meanOf(parts, of);
    return { ...p, x: mean(({ x }) => x), y: mean(({ y }) => y), aim: p.aim + mean(({ aim }) => turnBetween(p.aim, aim)) };
  }
}

export function meanOf<Player>(parts: ReadonlyArray<Part<Player>>, of: (player: Player) => number): number {
  return parts.reduce((sum, { player, weight }) => sum + weight * of(player), 0);
}

function mapPlayers<Player>(players: Readonly<Record<string, Player>>, map: (player: Player, id: string) => Player): Record<string, Player> {
  return Object.fromEntries(Object.entries(players).map(([id, player]) => [id, map(player, id)]));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** The short way round from one angle to another. */
export function turnBetween(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

/** The short way round, with the result in [-π, π]. */
export function lerpAngle(a: number, b: number, t: number): number {
  const angle = a + turnBetween(a, b) * t;
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}
