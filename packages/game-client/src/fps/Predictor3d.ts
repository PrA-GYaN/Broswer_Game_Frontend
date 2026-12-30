import { GUNS_3D, createState3d, doorInReach, stepWithActions3d, type DoorState, type GameState3d, type PlayerInput3d, type PlayerState3d, type Vec3, type World3d } from "@pragyan0000/arena-game-core";
import { Action3d, type Arena3dStateSnapshot, type Input3dMsg } from "@pragyan0000/arena-protocol";
import { EARLY_ACTION_TICKS, MAX_PENDING } from "../netcode/Predictor.js";
import { ZERO, minus } from "./vectors.js";

/**
 * Predicts the player's own character in the 3D mode (F8-T05), as Predictor does in Classic:
 * game-core's own step moves it, with jumps, ramps, ammo and reloading, and every state of
 * the server is the new start for the inputs it hasn't confirmed. A door the player uses is
 * predicted too (F10-T02), and stops them as the server's would. HP never is.
 */
export class Predictor3d {
  readonly #world: World3d;
  #state: GameState3d | undefined;
  #pending: Input3dMsg[] = [];
  #playing = false;

  constructor(
    world: World3d,
    readonly selfId: string,
  ) {
    this.#world = world;
  }

  /** The player as predicted. Undefined before the first state, and when they are not in the room. */
  get self(): PlayerState3d | undefined {
    return this.#state?.players.find((p) => p.id === this.selfId);
  }

  /** The tick at which the server should apply the newest input. */
  get tick(): number {
    return this.#state?.tick ?? 0;
  }

  /** In the order of the map's list. */
  get doors(): readonly DoorState[] {
    return this.#state?.doors ?? [];
  }

  /** The door whose switch the player can use now, as its place in the map's list. */
  get doorInReach(): number | undefined {
    const { self } = this;
    return this.#playing && self?.alive ? doorInReach(this.#world, self) : undefined;
  }

  get pendingCount(): number {
    return this.#pending.length;
  }

  /** Applies an input at once and keeps it until it is confirmed. Returns the accepted actions. Nobody moves outside `playing`. */
  apply(input: Input3dMsg): number {
    this.#pending.push(input);
    if (this.#pending.length > MAX_PENDING) this.#pending.shift();
    return this.#playing ? this.#step(input) : 0;
  }

  /** Starts again from the server's state, then re-applies the inputs it hasn't confirmed. Returns where the player was minus where they are. */
  reconcile(snapshot: Arena3dStateSnapshot): Vec3 {
    const before = this.self;
    this.#playing = snapshot.phase === "playing";
    this.#state = {
      ...createState3d(0), // the seed doesn't matter: only the server draws random numbers
      tick: snapshot.serverTick,
      // Sorted by id, as on the server. `airDebt` is only for players whose inputs don't come, and the server doesn't send it.
      players: Object.entries(snapshot.players)
        .map(([id, { lastProcessedSeq: _seq, name: _name, bot: _bot, ...player }]) => ({ id, ...player, airDebt: 0 }))
        .sort((a, b) => (a.id < b.id ? -1 : 1)),
      doors: this.#world.map.doors.map(({ id }) => snapshot.doors[id] ?? { open: true, changedAt: 0 }),
    };
    const confirmed = snapshot.players[this.selfId]?.lastProcessedSeq ?? 0;
    this.#pending = this.#pending.filter(({ seq }) => seq > confirmed);
    if (this.#playing) for (const input of this.#pending) this.#step(input);

    const after = this.self;
    return before && after ? minus(before, after) : ZERO;
  }

  /** Where the player would be one tick from now with this input. Changes nothing. */
  preview(input: PlayerInput3d): PlayerState3d | undefined {
    if (!this.#state || !this.#playing) return this.self;
    return this.#next(input).state.players.find((p) => p.id === this.selfId);
  }

  /** The held actions without those the server would clearly refuse. */
  worthSending(actions: number): number {
    const self = this.self;
    if (!self?.alive || !this.#playing) return 0;
    let mask: number = Action3d.JUMP;
    if (this.tick + 1 + EARLY_ACTION_TICKS >= Math.max(self.fireReadyAt, self.reloadUntil)) mask |= Action3d.FIRE;
    if (self.ammo < GUNS_3D[self.weapon].magazine && self.reloadUntil === 0) mask |= Action3d.RELOAD;
    if (GUNS_3D[self.weapon].scope) mask |= Action3d.SCOPE;
    if (this.doorInReach !== undefined) mask |= Action3d.USE;
    return actions & mask;
  }

  /** Forgets the unconfirmed inputs: they were lost with the connection. */
  dropPending(): void {
    this.#pending = [];
  }

  #next(input: PlayerInput3d) {
    return stepWithActions3d(this.#world, this.#state!, new Map([[this.selfId, input]]));
  }

  #step(input: PlayerInput3d): number {
    const { state, actions } = this.#next(input);
    this.#state = state;
    return actions.get(this.selfId)?.accepted ?? 0;
  }
}
