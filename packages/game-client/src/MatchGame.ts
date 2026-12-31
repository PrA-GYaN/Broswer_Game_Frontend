/**
 * What the games of both modes share (SRS §7): the connection, the client ticks, the
 * server's clock, and what the page shows around the canvas. Game plays Classic and
 * Game3d the 3D mode; each brings its renderer, its controls and its prediction.
 */
import { TICK_MS } from "@pragyan0000/arena-game-core";
import type { MatchSummary, Weapon } from "@pragyan0000/arena-protocol";
import type { JoinAccess } from "./access/PlayerAccess.js";
import { refusalOfJoin, type Refusal } from "./access/refusal.js";
import { Sounds } from "./audio/Sounds.js";
import { LONGEST_INTERP_DELAY_MS, parseSettings, type ClientSettings } from "./config.js";
import { ArenaConnection, type JoinTarget, type LeaveReason } from "./net/ArenaConnection.js";
import type { Wire } from "./net/wire.js";
import { Ewma } from "./netcode/Ewma.js";
import { FixedTicker } from "./netcode/FixedTicker.js";
import { InterpDelay } from "./netcode/InterpDelay.js";
import { Playback } from "./netcode/Playback.js";
import { RateCounter } from "./netcode/RateCounter.js";
import { ServerClock } from "./netcode/ServerClock.js";
import type { InterpolationBuffer } from "./netcode/SnapshotBuffer.js";
import type { ArenaRenderer } from "./render/ArenaRenderer.js";
import type { AimView, DebugView, GameStatus, GameView, MatchState, MatchView } from "./view.js";

/** The page is updated this often, and at once when the status changes. */
const VIEW_INTERVAL_MS = 50;
const MAX_CORRECTION_WINDOW_MS = 5000;
/**
 * No input is sent after this long without a state (they come every 50 ms). The connection is
 * stalled, and everything sent meanwhile would arrive at once: the server uses 6 late
 * inputs at most, and kicks a player for more than 60 messages in one second.
 */
const STALL_MS = 500;

export interface GameOptions {
  /** The canvas is added to this element and fills it. */
  readonly host: HTMLElement;
  /** ws:// or wss:// address of the game server. */
  readonly serverUrl: string;
  /** Gets the game tokens to join with. */
  readonly access: JoinAccess;
  readonly target: JoinTarget;
  /** What the player has picked, for the whole match. */
  readonly weapon: Weapon;
  /** The page's query string, for the settings in config.ts. */
  readonly search?: string;
}

export interface FrameTime {
  readonly now: number;
  readonly elapsedMs: number;
}

export abstract class MatchGame<State extends MatchState, Message> {
  readonly sounds = new Sounds();
  readonly settings: ClientSettings;
  protected readonly connection: ArenaConnection<State, Message>;
  protected readonly ticker = new FixedTicker();
  protected readonly clock = new ServerClock();
  protected readonly rtt = new Ewma();
  readonly #interpDelay: InterpDelay;
  readonly #playback = new Playback();
  protected state: State | undefined;
  protected summary: MatchSummary | undefined;
  /** Whether client ticks are running: connected, and hearing from the server. */
  protected ticking = false;
  /** Where everybody was drawn in the last frame, and the rewind of the last shot. */
  protected positions: DebugView["positions"] = [];
  protected rewindMs: number | undefined;

  readonly #options: GameOptions;
  readonly #sent = new RateCounter();
  readonly #received = new RateCounter();
  readonly #listeners = new Set<() => void>();
  readonly #stop = new AbortController();
  #renderer: ArenaRenderer | undefined;
  #status: GameStatus = { kind: "connecting" };
  #reconnectDeadlineMs = 0;
  #stateAtMs = -Infinity;
  /** Of the last state on this connection. */
  #newestTick: number | undefined;
  #corrections: Array<{ readonly atMs: number; readonly size: number }> = [];
  #frame = 0;
  #lastFrameMs: number | undefined;
  #viewedMs = -Infinity;
  #view: GameView = { status: this.#status, match: undefined, debug: undefined };

  constructor(options: GameOptions, wire: Wire<State, Message>) {
    this.#options = options;
    this.settings = parseSettings(options.search ?? "");
    const { interpDelayMs, interpDelayIsFixed } = this.settings;
    this.#interpDelay = new InterpDelay(interpDelayMs, interpDelayIsFixed ? interpDelayMs : LONGEST_INTERP_DELAY_MS);
    this.connection = new ArenaConnection(options.serverUrl, options.access, this.settings.latency, wire, {
      sent: () => this.#sent.add(performance.now()),
      received: () => this.#received.add(performance.now()),
      joined: (sessionId) => {
        this.onJoined(sessionId);
        this.#setStatus({ kind: "connected" });
      },
      state: (snapshot) => this.#onState(snapshot),
      summary: (summary) => (this.summary = summary),
      message: (message) => this.onMessage(message),
      rtt: (ms) => this.rtt.add(ms),
      dropped: (deadlineMs) => {
        this.#reconnectDeadlineMs = deadlineMs;
        this.#setStatus(this.#reconnecting());
      },
      reconnected: () => {
        // Everything measured on the old connection is out of date.
        this.clock.reset();
        this.#interpDelay.reset();
        this.#playback.reset();
        this.#newestTick = undefined;
        this.buffer.clear();
        this.rtt.reset();
        this.ticker.reset();
        this.onReconnected();
        this.#setStatus({ kind: "connected" });
      },
      left: (reason) => {
        this.onLeft();
        this.#setStatus(this.#afterLeaving(reason));
      },
    });
    // Closing the tab is leaving. Otherwise the server would hold the slot for 20 s, and the
    // others would play against a character that just stands there.
    window.addEventListener("pagehide", () => this.connection.dispose(), { signal: this.#stop.signal });
    // Not yet: the fields of the class that extends this one don't exist until its constructor is done.
    queueMicrotask(() => void this.#start());
  }

  /** The other players, a moment in the past. */
  protected abstract readonly buffer: Pick<InterpolationBuffer<unknown>, "clear" | "newestTick" | "underruns">;
  protected abstract readonly pendingInputs: number;
  /** Makes the canvas and the controls. */
  protected abstract open(host: HTMLElement): Promise<ArenaRenderer>;
  /** Removes the controls. The renderer is removed afterwards. */
  protected abstract close(): void;
  protected abstract onJoined(selfId: string): void;
  /** Takes in a state. Returns how far the prediction was off. `this.state` is still the one before. */
  protected abstract onSnapshot(snapshot: State, now: number): number;
  /** A message that only this mode has. */
  protected abstract onMessage(message: Message): void;
  protected abstract onReconnected(): void;
  /** Runs the client ticks that are due if `ticking`, and hands everything to the renderer. */
  protected abstract update(time: FrameTime): void;
  /** Undefined before the player has joined. */
  protected abstract viewOf(state: State, now: number): MatchView | undefined;
  protected onLeft(): void {}
  /** Why this page can't play the match of this state. Undefined if it can. */
  protected refusalOf(_snapshot: State): Refusal | undefined {
    return undefined;
  }
  protected aimView(): AimView | undefined {
    return undefined;
  }

  /** For React's useSyncExternalStore. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly getView = (): GameView => this.#view;

  /** Leaves the room and removes the canvas. */
  dispose(): void {
    this.#stop.abort();
    cancelAnimationFrame(this.#frame);
    this.connection.dispose();
    if (this.#renderer) this.close();
    this.sounds.dispose();
    this.#renderer?.destroy();
    this.#renderer = undefined;
    this.#listeners.clear();
  }

  async #start(): Promise<void> {
    if (this.#stop.signal.aborted) return;
    this.sounds.prepare();
    try {
      // Together: the graphics can take a second or more, and the match doesn't wait for them.
      await Promise.all([this.#startDrawing(), this.connection.join(this.#options.target, this.#options.weapon)]);
    } catch (error) {
      if (this.#stop.signal.aborted) return;
      this.#refuse(refusalOfJoin(error));
    }
  }

  #refuse(refusal: Refusal): void {
    this.connection.dispose();
    // Only the reason: the error itself may have the address of the connection in it, with the token.
    console.warn("Could not join the arena:", refusal.reason);
    this.#setStatus({ kind: "refused", refusal });
  }

  async #startDrawing(): Promise<void> {
    const renderer = await this.open(this.#options.host);
    this.#renderer = renderer;
    if (this.#stop.signal.aborted) {
      this.close();
      return renderer.destroy();
    }
    this.#frame = requestAnimationFrame(this.#onFrame);
  }

  #onState(snapshot: State): void {
    if (this.#status.kind === "refused") return;
    const refusal = this.refusalOf(snapshot);
    if (refusal) return this.#refuse(refusal);
    const now = performance.now();
    this.#stateAtMs = now;
    this.clock.patch(snapshot.serverTick, now);
    if (this.#newestTick !== undefined) this.#interpDelay.stateArrived((this.clock.tickAt(now) - this.#newestTick) * TICK_MS, now);
    this.#newestTick = snapshot.serverTick;
    const size = this.onSnapshot(snapshot, now);
    this.state = snapshot;
    this.#corrections.push({ atMs: now, size });
    while (now - this.#corrections[0]!.atMs > MAX_CORRECTION_WINDOW_MS) this.#corrections.shift();
  }

  /**
   * `now` is when the browser started this frame, which is as even as the display. The time at
   * which it gets round to calling this is not: it can be 10 ms later in one frame than in the
   * next, and everything that moves would shake by as much.
   */
  readonly #onFrame = (now: number): void => {
    this.#frame = requestAnimationFrame(this.#onFrame);
    const renderer = this.#renderer!;
    const elapsedMs = Math.max(0, now - (this.#lastFrameMs ?? now));
    this.#lastFrameMs = now;

    renderer.layout();
    this.#interpDelay.advance(elapsedMs);
    this.#playback.advance(this.clock.tickAt(now) - this.#interpDelay.ms / TICK_MS, this.buffer.newestTick, elapsedMs);
    this.ticking = this.connection.isOpen && now - this.#stateAtMs < STALL_MS;
    if (!this.ticking) this.ticker.reset(); // the time that passes now is not caught up
    this.update({ now, elapsedMs });
    renderer.render(now);

    if (now - this.#viewedMs >= VIEW_INTERVAL_MS) this.publish(now);
  };

  #reconnecting(): GameStatus {
    return { kind: "reconnecting", secondsLeft: Math.max(0, Math.ceil((this.#reconnectDeadlineMs - performance.now()) / 1000)) };
  }

  #afterLeaving(reason: LeaveReason): GameStatus {
    // The server closes the room after the results; whatever the close looks like, the match is over.
    if (this.state?.phase === "ended") return { kind: "finished" };
    return { kind: "lost", reason: reason === "left" ? "disconnected" : reason };
  }

  #setStatus(status: GameStatus): void {
    this.#status = status;
    this.publish(performance.now());
  }

  /** Tells the page what to show. */
  protected publish(now: number): void {
    this.#viewedMs = now;
    if (this.#status.kind === "reconnecting") this.#status = this.#reconnecting();
    const over = this.#status.kind === "finished" || this.#status.kind === "lost";
    this.#view = {
      status: this.#status,
      match: (this.state && !over ? this.viewOf(this.state, now) : undefined) ?? this.#view.match, // as it was when the room closed
      aim: this.aimView(),
      debug: {
        rttMs: this.rtt.value,
        serverTick: Math.floor(this.clock.tickAt(now)),
        serverTickMs: this.clock.serverTickMs,
        pendingInputs: this.pendingInputs,
        correction: this.#corrections.at(-1)?.size ?? 0,
        maxCorrection: Math.max(0, ...this.#corrections.map(({ size }) => size)),
        interpDelayMs: this.#interpDelay.ms,
        bufferMs: (this.buffer.newestTick - this.remoteTick) * TICK_MS,
        underruns: this.buffer.underruns,
        rewindMs: this.rewindMs,
        messagesIn: this.#received.perSecond(now),
        messagesOut: this.#sent.perSecond(now),
        positions: this.positions,
      },
    };
    for (const listener of this.#listeners) listener();
  }

  /** The server tick at which the other players are drawn in this frame. */
  protected get remoteTick(): number {
    return this.#playback.tick;
  }
}
