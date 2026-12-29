import { ColyseusSDK, type Room } from "@colyseus/sdk";
import {
  BULLET_END_MESSAGE,
  BULLET_START_MESSAGE,
  INPUT_MESSAGE,
  MATCH_SUMMARY_MESSAGE,
  PING_MESSAGE,
  PONG_MESSAGE,
  RECONNECTION_WINDOW_S,
  arenaJoinOptions,
  matchSummarySchema,
  privateHostOptions,
  privateJoinOptions,
  roomsOf,
  type MatchSummary,
  type PingMsg,
  type Weapon,
} from "@pragyan0000/arena-protocol";
import type { JoinAccess } from "../access/PlayerAccess.js";
import { RefusedError, refusalOfJoin } from "../access/refusal.js";
import type { LatencySettings } from "../config.js";
import type { Wire } from "./wire.js";
import { tapTransport, type TappableConnection, type TransportCounters } from "./tapTransport.js";

/** Close codes of the game server. The SDK has them, but doesn't export them. */
const CLOSE = { CONSENTED: 4000, SERVER_SHUTDOWN: 4001, WITH_ERROR: 4002, FAILED_TO_RECONNECT: 4003, MAY_TRY_RECONNECT: 4010 } as const;

/** Joins tried when a public room starts its match just before we get in. */
const JOIN_ATTEMPTS = 3;
const PING_INTERVAL_MS = 1000;
/** The server sends 20 states a second, so this long without any means the connection is dead. */
const SILENCE_MS = 5000;
/** A reconnection attempt that takes longer than this is given up for a new one. */
const ATTEMPT_TIMEOUT_MS = 4000;

/** Which room to join, among those of the game's mode. */
export type JoinTarget =
  | { readonly kind: "public" }
  /** A new private room. Its code is then in the state. */
  | { readonly kind: "host"; readonly bots: boolean }
  /** The private room with this code. JoinAccess.findRoom says beforehand which mode it plays. */
  | { readonly kind: "code"; readonly code: string };

/** Why the player is no longer in the room. */
export type LeaveReason = "left" | "slot-lost" | "kicked" | "server-restart" | "disconnected";

export interface ConnectionEvents<State, Start, End> extends TransportCounters {
  joined(sessionId: string): void;
  state(snapshot: State): void;
  /** The final result, once, when the match ends. */
  summary(summary: MatchSummary): void;
  /** The bullets fired, and those that ended, in one tick. */
  bulletsStarted(bullets: readonly Start[]): void;
  bulletsEnded(bullets: readonly End[]): void;
  rtt(ms: number): void;
  /** The connection dropped. The server holds the slot until `deadlineMs` (performance.now()). */
  dropped(deadlineMs: number): void;
  reconnected(): void;
  left(reason: LeaveReason): void;
}

/** The arena room as the game sees it: joining, pings, reconnection and leaving (F1-T05, F2-T04, F4-T07). */
export class ArenaConnection<State, Start, End> {
  readonly #sdk: Pick<ColyseusSDK, "auth" | "joinOrCreate" | "create" | "joinById">;
  readonly #access: JoinAccess;
  readonly #latency: LatencySettings;
  readonly #wire: Wire<State, Start, End>;
  readonly #events: ConnectionEvents<State, Start, End>;
  #room: Room | undefined;
  #disposed = false;
  #lastStateAt = 0;
  #reconnecting = false;
  #slotLost = false;
  /** A ping is on its way. The SDK times a pong from the latest ping, so a second one would make the RTT look short. */
  #pinging = false;
  #pingTimer: ReturnType<typeof setInterval> | undefined;
  #deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  #attemptTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(sdk: string | Pick<ColyseusSDK, "auth" | "joinOrCreate" | "create" | "joinById">, access: JoinAccess, latency: LatencySettings, wire: Wire<State, Start, End>, events: ConnectionEvents<State, Start, End>) {
    this.#sdk = typeof sdk === "string" ? new ColyseusSDK(sdk) : sdk;
    this.#access = access;
    this.#latency = latency;
    this.#wire = wire;
    this.#events = events;
  }

  /** Whether an input sent now would reach the server. */
  get isOpen(): boolean {
    return this.#room !== undefined && !this.#reconnecting && this.#room.connection.isOpen;
  }

  /** Rejects with a RefusedError when the server doesn't let the player in, or can't be reached. */
  async join(target: JoinTarget, weapon: Weapon): Promise<void> {
    const room = await this.#joinRoom(target, weapon);
    // Before the first state arrives, so that every message after the handshake is counted and delayed.
    tapTransport(room.connection as unknown as TappableConnection, this.#latency, this.#events);
    if (this.#disposed) {
      void room.leave().catch(() => undefined);
      return;
    }
    this.#room = room;
    // The SDK would give up on a connection that drops within 5 s, and decides by the number of
    // attempts. The time the server holds the slot is what matters, so the deadline is ours.
    Object.assign(room.reconnection, { minUptime: 0, maxRetries: Infinity, delay: 250, minDelay: 250, maxDelay: 1500 });

    this.#events.joined(room.sessionId);
    this.#lastStateAt = performance.now();
    room.onMessage(PING_MESSAGE, ({ id }: PingMsg) => room.send(PONG_MESSAGE, { id }));
    room.onStateChange((state: { toJSON(): unknown }) => {
      this.#lastStateAt = performance.now();
      this.#events.state(this.#wire.state.parse(state.toJSON()));
    });
    room.onMessage(MATCH_SUMMARY_MESSAGE, (message: unknown) => {
      const summary = matchSummarySchema.safeParse(message);
      // The scores in the state say nearly the same, so the results can do without it.
      if (summary.success) this.#events.summary(summary.data);
      else console.warn("The match summary can't be read:", summary.error.message);
    });
    room.onMessage(BULLET_START_MESSAGE, (message: unknown) => this.#events.bulletsStarted(this.#wire.bulletStarts.parse(message)));
    room.onMessage(BULLET_END_MESSAGE, (message: unknown) => this.#events.bulletsEnded(this.#wire.bulletEnds.parse(message)));
    room.onDrop(() => this.#onDrop());
    room.onReconnect(() => this.#onReconnect());
    room.onLeave((code) => this.#onLeave(code));
    // Errors after the join come with a close, which is handled above.
    room.onError(() => undefined);
    this.#pingTimer = setInterval(() => this.#everySecond(), PING_INTERVAL_MS);
  }

  sendInput(input: { readonly seq: number }): void {
    this.#room?.send(INPUT_MESSAGE, input);
  }

  /** Leaves on purpose, which frees the slot at once. No event follows. */
  dispose(): void {
    this.#disposed = true;
    this.#stopTimers();
    void this.#room?.leave().catch(() => undefined);
  }

  async #joinRoom(target: JoinTarget, weapon: Weapon): Promise<Room> {
    let renewed = false;
    for (let attempt = 1; ; ) {
      // Every join needs a valid token. Coming back to a held slot doesn't, and doesn't come through here.
      this.#sdk.auth.token = await (renewed ? this.#access.renewGameToken() : this.#access.gameToken());
      try {
        return await this.#enter(target, weapon);
      } catch (error) {
        const refusal = refusalOfJoin(error);
        if (refusal.reason === "unauthorized" && !renewed && !this.#disposed) renewed = true;
        // Another public room will do. A private room's match is the only one it has.
        else if (refusal.reason === "room_started" && target.kind === "public" && attempt < JOIN_ATTEMPTS && !this.#disposed) attempt++;
        else throw new RefusedError(refusal);
      }
    }
  }

  async #enter(target: JoinTarget, weapon: Weapon): Promise<Room> {
    const { mode } = this.#wire;
    switch (target.kind) {
      case "public":
        return this.#sdk.joinOrCreate(roomsOf(mode).public, arenaJoinOptions(mode, weapon));
      case "host":
        return this.#sdk.create(roomsOf(mode).private, privateHostOptions(target.bots, mode, weapon));
      case "code":
        return this.#sdk.joinById((await this.#access.findRoom(target.code)).roomId, privateJoinOptions(target.code, weapon));
    }
  }

  #everySecond(): void {
    if (this.#reconnecting) return;
    // A network that vanished without closing the socket: close it, which starts the reconnection.
    if (performance.now() - this.#lastStateAt > SILENCE_MS) this.#room?.connection.close(CLOSE.MAY_TRY_RECONNECT);
    else if (this.isOpen && !this.#pinging) {
      this.#pinging = true;
      this.#room?.ping((ms) => {
        this.#pinging = false;
        this.#events.rtt(ms);
      });
    }
  }

  /** Also called after every failed attempt to reconnect. */
  #onDrop(): void {
    if (this.#disposed) return;
    clearTimeout(this.#attemptTimer);
    this.#attemptTimer = setTimeout(() => this.#room?.connection.close(), ATTEMPT_TIMEOUT_MS);
    if (this.#reconnecting) return;
    this.#reconnecting = true;
    const windowMs = RECONNECTION_WINDOW_S * 1000;
    this.#deadlineTimer = setTimeout(() => {
      this.#slotLost = true;
      void this.#room?.leave().catch(() => undefined);
    }, windowMs);
    this.#events.dropped(performance.now() + windowMs);
  }

  #onReconnect(): void {
    clearTimeout(this.#attemptTimer);
    clearTimeout(this.#deadlineTimer);
    this.#reconnecting = false;
    this.#pinging = false; // its pong was lost with the old connection
    this.#lastStateAt = performance.now();
    if (!this.#disposed) this.#events.reconnected();
  }

  #onLeave(code: number): void {
    this.#stopTimers();
    this.#room = undefined;
    if (!this.#disposed) this.#events.left(this.#reasonFor(code));
  }

  #reasonFor(code: number): LeaveReason {
    if (this.#slotLost || code === CLOSE.FAILED_TO_RECONNECT) return "slot-lost";
    if (code === CLOSE.WITH_ERROR) return this.#reconnecting ? "slot-lost" : "kicked";
    if (code === CLOSE.SERVER_SHUTDOWN) return "server-restart";
    if (code === CLOSE.CONSENTED || code === 1000) return "left";
    return "disconnected";
  }

  #stopTimers(): void {
    clearInterval(this.#pingTimer);
    clearTimeout(this.#deadlineTimer);
    clearTimeout(this.#attemptTimer);
  }
}
