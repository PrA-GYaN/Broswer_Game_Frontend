import { createState, gunOf, stepWithActions, type GameState, type PlayerInput, type PlayerState } from "@pragyan0000/arena-game-core";
import { Action, type ArenaStateSnapshot, type InputMsg } from "@pragyan0000/arena-protocol";

/** Unconfirmed inputs kept, at most: 4 s. Older ones will never be confirmed. */
export const MAX_PENDING = 120;
/**
 * An action is also sent this many ticks before the client thinks it is ready. The
 * server may apply the input a little later than predicted, and would then accept it.
 */
export const EARLY_ACTION_TICKS = 3;

export interface Correction {
  /** Where the prediction was, minus where it is now. */
  readonly dx: number;
  readonly dy: number;
  readonly size: number;
}
const NO_CORRECTION: Correction = { dx: 0, dy: 0, size: 0 };

/**
 * Predicts the player's own character with the server's own rules (F2-T01,
 * F2-T02, SRS §7.4). `game-core`'s step moves it, starts its dash and shield and
 * runs its cooldowns, ammo and reloading, exactly as the server will when the input arrives.
 *
 * The other players are part of the simulation as obstacles, where the last
 * state had them. HP is never predicted: only the server deals damage.
 */
export class Predictor {
  #state: GameState | undefined;
  #pending: InputMsg[] = [];
  #playing = false;

  constructor(readonly selfId: string) {}

  /** The player as predicted. Undefined before the first state, and when they are not in the room. */
  get self(): PlayerState | undefined {
    return this.#state?.players.find((p) => p.id === this.selfId);
  }

  /** The tick at which the server should apply the newest input. */
  get tick(): number {
    return this.#state?.tick ?? 0;
  }

  get pendingCount(): number {
    return this.#pending.length;
  }

  /**
   * Applies an input at once and keeps it until the server confirms it. Returns the
   * accepted actions, as a bitmask. Outside `playing` the server confirms inputs without
   * applying them, so nothing is predicted then either.
   */
  apply(input: InputMsg): number {
    this.#pending.push(input);
    if (this.#pending.length > MAX_PENDING) this.#pending.shift();
    return this.#playing ? this.#step(input) : 0;
  }

  /** Starts again from the server's state, then re-applies the inputs it hasn't confirmed. */
  reconcile(snapshot: ArenaStateSnapshot): Correction {
    const before = this.self;
    this.#playing = snapshot.phase === "playing";
    this.#state = {
      ...createState(0), // the seed doesn't matter: only the server draws random numbers and fires bullets
      tick: snapshot.serverTick,
      // Sorted by id, as on the server: collisions are resolved in this order.
      players: Object.entries(snapshot.players)
        .map(([id, { lastProcessedSeq: _seq, ...player }]) => ({ id, ...player }))
        .sort((a, b) => (a.id < b.id ? -1 : 1)),
    };
    const confirmed = snapshot.players[this.selfId]?.lastProcessedSeq ?? 0;
    this.#pending = this.#pending.filter(({ seq }) => seq > confirmed);
    if (this.#playing) for (const input of this.#pending) this.#step(input);

    const after = this.self;
    if (!before || !after) return NO_CORRECTION;
    const dx = before.x - after.x;
    const dy = before.y - after.y;
    return { dx, dy, size: Math.hypot(dx, dy) };
  }

  /** Where the player would be one tick from now with this input. Changes nothing. */
  preview(input: PlayerInput): PlayerState | undefined {
    if (!this.#state || !this.#playing) return this.self;
    return this.#next(input).state.players.find((p) => p.id === this.selfId);
  }

  /** The held actions without those that are clearly still cooling down, which the server would only refuse and count. */
  worthSending(actions: number): number {
    const self = this.self;
    if (!self?.alive || !this.#playing) return 0;
    const soon = this.tick + 1 + EARLY_ACTION_TICKS;
    let mask = 0;
    if (soon >= self.dashReadyAt) mask |= Action.DASH;
    if (soon >= Math.max(self.fireReadyAt, self.reloadUntil)) mask |= Action.FIRE;
    const gun = gunOf(self);
    if (!gun && soon >= self.shieldReadyAt) mask |= Action.SHIELD;
    if (gun && self.ammo < gun.magazine && self.reloadUntil === 0) mask |= Action.RELOAD;
    return actions & mask;
  }

  /** Forgets the unconfirmed inputs: they were lost with the connection. */
  dropPending(): void {
    this.#pending = [];
  }

  #next(input: PlayerInput) {
    return stepWithActions(this.#state!, new Map([[this.selfId, input]]));
  }

  #step(input: PlayerInput): number {
    const { state, actions } = this.#next(input);
    this.#state = state;
    return actions.get(this.selfId)?.accepted ?? 0;
  }
}
