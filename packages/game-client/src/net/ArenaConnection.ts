import { ColyseusSDK, type Room } from "@colyseus/sdk";
import {
  ARENA_ROOM,
  INPUT_MESSAGE,
  MATCH_STARTED_CODE,
  PING_MESSAGE,
  PONG_MESSAGE,
  PROTOCOL_MISMATCH_CODE,
  RECONNECTION_WINDOW_S,
  arenaJoinOptions,
  arenaStateSchema,
  type ArenaStateSnapshot,
  type InputMsg,
  type PingMsg,
} from "@pragyan0000/arena-protocol";
import type { LatencySettings } from "../config.js";
import { tapTransport, type TappableConnection, type TransportCounters } from "./tapTransport.js";

/** Close codes of the game server. The SDK has them, but doesn't export them. */
const CLOSE = { CONSENTED: 4000, SERVER_SHUTDOWN: 4001, WITH_ERROR: 4002, FAILED_TO_RECONNECT: 4003, MAY_TRY_RECONNECT: 4010 } as const;

/** Joins tried when a room starts its match just before we get in. */
const JOIN_ATTEMPTS = 3;
const PING_INTERVAL_MS = 1000;
/** The server sends 20 states a second, so this long without any means the connection is dead. */
const SILENCE_MS = 5000;
/** A reconnection attempt that takes longer than this is given up for a new one. */
const ATTEMPT_TIMEOUT_MS = 4000;

/** Why the player is no longer in the room. */
export type LeaveReason = "left" | "slot-lost" | "kicked" | "server-restart" | "disconnected";

export interface ConnectionEvents extends TransportCounters {
  joined(sessionId: string): void;
  state(snapshot: ArenaStateSnapshot): void;
  rtt(ms: number): void;
  /** The connection dropped. The server holds the slot until `deadlineMs` (performance.now()). */
  dropped(deadlineMs: number): void;
  reconnected(): void;
  left(reason: LeaveReason): void;
}

/** The server speaks another version of the protocol: only a page refresh helps (F1-T06). */
export class OutdatedClientError extends Error {
  override readonly name = "OutdatedClientError";
}

/** The arena room as the game sees it: joining, pings, reconnection and leaving (F1-T05, F2-T04, F4-T07). */
export class ArenaConnection {
  readonly #sdk: ColyseusSDK;
  readonly #latency: LatencySettings;
  readonly #events: ConnectionEvents;
  #room: Room | undefined;
  #disposed = false;
  #lastStateAt = 0;
  #reconnecting = false;
  #slotLost = false;
  #pingTimer: ReturnType<typeof setInterval> | undefined;
  #deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  #attemptTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(serverUrl: string, latency: LatencySettings, events: ConnectionEvents) {
    this.#sdk = new ColyseusSDK(serverUrl);
    this.#latency = latency;
    this.#events = events;
  }

  /** Whether an input sent now would reach the server. */
  get isOpen(): boolean {
    return this.#room !== undefined && !this.#reconnecting && this.#room.connection.isOpen;
  }

  async join(): Promise<void> {
    const room = await this.#joinRoom();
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
      this.#events.state(arenaStateSchema.parse(state.toJSON()));
    });
    room.onDrop(() => this.#onDrop());
    room.onReconnect(() => this.#onReconnect());
    room.onLeave((code) => this.#onLeave(code));
    // Errors after the join come with a close, which is handled above.
    room.onError(() => undefined);
    this.#pingTimer = setInterval(() => this.#everySecond(), PING_INTERVAL_MS);
  }

  sendInput(input: InputMsg): void {
    this.#room?.send(INPUT_MESSAGE, input);
  }

  /** Leaves on purpose, which frees the slot at once. No event follows. */
  dispose(): void {
    this.#disposed = true;
    this.#stopTimers();
    void this.#room?.leave().catch(() => undefined);
  }

  async #joinRoom(): Promise<Room> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.#sdk.joinOrCreate(ARENA_ROOM, arenaJoinOptions());
      } catch (error) {
        const { code, message } = error as { code?: unknown; message?: string };
        if (code === PROTOCOL_MISMATCH_CODE) throw new OutdatedClientError(message);
        if (code !== MATCH_STARTED_CODE || attempt === JOIN_ATTEMPTS || this.#disposed) throw error;
      }
    }
  }

  #everySecond(): void {
    if (this.#reconnecting) return;
    // A network that vanished without closing the socket: close it, which starts the reconnection.
    if (performance.now() - this.#lastStateAt > SILENCE_MS) this.#room?.connection.close(CLOSE.MAY_TRY_RECONNECT);
    else this.#room?.ping((ms) => this.#events.rtt(ms));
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
