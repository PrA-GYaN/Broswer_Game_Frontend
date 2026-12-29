/**
 * The browser game (SRS §7): puts the connection, the controls, the netcode and
 * the renderer together, and tells the page what to show around the canvas.
 *
 * Every display frame it
 *   1. runs the client ticks that are due: one input each, predicted at once and sent;
 *   2. draws the player's own character where it is predicted to be;
 *   3. draws everyone else where they were INTERP_DELAY ago, from the server's states.
 */
import { TICK_MS, isShielded, type PlayerState } from "@pragyan0000/arena-game-core";
import { Action, type ArenaStateSnapshot, type InputMsg, type MatchSummary, type Weapon } from "@pragyan0000/arena-protocol";
import type { JoinAccess } from "./access/PlayerAccess.js";
import { refusalOfJoin } from "./access/refusal.js";
import { parseSettings, type ClientSettings } from "./config.js";
import { Controls, type HeldControls } from "./input/Controls.js";
import { ArenaConnection, type JoinTarget, type LeaveReason } from "./net/ArenaConnection.js";
import { DISTANT, Sounds } from "./audio/Sounds.js";
import { BulletTracks } from "./netcode/BulletTracks.js";
import { CorrectionSmoother } from "./netcode/CorrectionSmoother.js";
import { Ewma } from "./netcode/Ewma.js";
import { FixedTicker } from "./netcode/FixedTicker.js";
import { Predictor } from "./netcode/Predictor.js";
import { RateCounter } from "./netcode/RateCounter.js";
import { ServerClock } from "./netcode/ServerClock.js";
import { SnapshotBuffer, lerp } from "./netcode/SnapshotBuffer.js";
import { estimateRewindTicks, laserLength, shotsBetween, type RemoteShot } from "./netcode/shots.js";
import { Renderer, type DrawnPlayer } from "./render/Renderer.js";
import { viewMatch, type DebugView, type GameStatus, type GameView } from "./view.js";

/** The page is updated this often, and at once when the status changes. */
const VIEW_INTERVAL_MS = 50;
const MAX_CORRECTION_WINDOW_MS = 5000;
/** A shot that would be shown later than this (after a stall) isn't shown at all. */
const STALE_SHOT_TICKS = 10;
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

/** A shot the player fired in this frame, as predicted. */
interface OwnShot {
  readonly seq: number;
  readonly aim: number;
}

export class Game {
  readonly sounds = new Sounds();
  readonly settings: ClientSettings;
  readonly #options: GameOptions;
  readonly #connection: ArenaConnection;
  readonly #ticker = new FixedTicker();
  readonly #clock = new ServerClock();
  readonly #rtt = new Ewma();
  readonly #buffer = new SnapshotBuffer();
  readonly #smoother = new CorrectionSmoother();
  readonly #sent = new RateCounter();
  readonly #received = new RateCounter();
  readonly #listeners = new Set<() => void>();
  readonly #stop = new AbortController();

  #renderer: Renderer | undefined;
  #controls: Controls | undefined;
  #predictor: Predictor | undefined;
  #state: ArenaStateSnapshot | undefined;
  #summary: MatchSummary | undefined;
  #status: GameStatus = { kind: "connecting" };
  #reconnectDeadlineMs = 0;
  #stateAtMs = -Infinity;
  /** Whether client ticks are running: connected, and hearing from the server. */
  #ticking = false;
  #seq = 0;
  #aim = 0;
  /** What the last frame was drawn with, to notice a change of the controls. */
  #drawnControls: HeldControls | undefined;
  /** The server tick at which the other players were drawn in the last frame. */
  #drawnTick = 0;
  #remoteShots: RemoteShot[] = [];
  #bullets: BulletTracks | undefined;
  /** Whether the player was reloading in the last frame, to hear it begin and end. */
  #reloading = false;
  #corrections: Array<{ readonly atMs: number; readonly size: number }> = [];
  #rewindMs: number | undefined;
  #positions: DebugView["positions"] = [];
  #frame = 0;
  #lastFrameMs: number | undefined;
  #viewedMs = -Infinity;
  #view: GameView = { status: this.#status, match: undefined, debug: undefined };

  constructor(options: GameOptions) {
    this.#options = options;
    this.settings = parseSettings(options.search ?? "");
    this.#connection = new ArenaConnection(options.serverUrl, options.access, this.settings.latency, {
      sent: () => this.#sent.add(performance.now()),
      received: () => this.#received.add(performance.now()),
      joined: (sessionId) => {
        this.#predictor = new Predictor(sessionId);
        this.#bullets = new BulletTracks(sessionId);
        this.#setStatus({ kind: "connected" });
      },
      state: (snapshot) => this.#onState(snapshot),
      summary: (summary) => (this.#summary = summary),
      bulletsStarted: (bullets) => this.#bullets?.start(bullets, performance.now()),
      bulletsEnded: (bullets) => this.#bullets?.end(bullets),
      rtt: (ms) => this.#rtt.add(ms),
      dropped: (deadlineMs) => {
        this.#reconnectDeadlineMs = deadlineMs;
        this.#setStatus(this.#reconnecting());
      },
      reconnected: () => {
        // Everything measured on the old connection is out of date.
        this.#predictor?.dropPending();
        this.#clock.reset();
        this.#buffer.clear();
        this.#rtt.reset();
        this.#ticker.reset();
        this.#remoteShots = [];
        this.#bullets?.clear();
        this.#setStatus({ kind: "connected" });
      },
      left: (reason) => this.#setStatus(this.#afterLeaving(reason)),
    });
    // Closing the tab is leaving. Otherwise the server would hold the slot for 20 s, and the
    // others would play against a character that just stands there.
    window.addEventListener("pagehide", () => this.#connection.dispose(), { signal: this.#stop.signal });
    void this.#start();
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
    this.#connection.dispose();
    this.#controls?.dispose();
    this.sounds.dispose();
    this.#renderer?.destroy();
    this.#renderer = undefined;
    this.#listeners.clear();
  }

  async #start(): Promise<void> {
    try {
      // Together: the graphics can take a second or more, and the match doesn't wait for them.
      await Promise.all([this.#startDrawing(), this.#connection.join(this.#options.target, this.#options.weapon)]);
    } catch (error) {
      if (this.#stop.signal.aborted) return;
      this.#connection.dispose();
      const refusal = refusalOfJoin(error);
      // Only the reason: the error itself may have the address of the connection in it, with the token.
      console.warn("Could not join the arena:", refusal.reason);
      this.#setStatus({ kind: "refused", refusal });
    }
  }

  async #startDrawing(): Promise<void> {
    const renderer = await Renderer.create(this.#options.host);
    if (this.#stop.signal.aborted) return renderer.destroy();
    this.#renderer = renderer;
    this.#controls = new Controls(renderer.canvas);
    this.#frame = requestAnimationFrame(this.#onFrame);
  }

  #onState(snapshot: ArenaStateSnapshot): void {
    const predictor = this.#predictor!;
    const now = performance.now();
    this.#stateAtMs = now;
    this.#clock.patch(snapshot.serverTick, now);
    this.#buffer.push(snapshot);
    this.#remoteShots.push(...shotsBetween(this.#state, snapshot, predictor.selfId));
    this.#state = snapshot;

    this.#bullets?.confirm(snapshot.players[predictor.selfId]?.lastProcessedSeq ?? 0);

    const { dx, dy, size } = predictor.reconcile(snapshot);
    this.#smoother.absorb(dx, dy);
    this.#corrections.push({ atMs: now, size });
    while (now - this.#corrections[0]!.atMs > MAX_CORRECTION_WINDOW_MS) this.#corrections.shift();
  }

  readonly #onFrame = (): void => {
    this.#frame = requestAnimationFrame(this.#onFrame);
    const renderer = this.#renderer!;
    const now = performance.now();
    const elapsedMs = now - (this.#lastFrameMs ?? now);
    this.#lastFrameMs = now;

    renderer.layout();
    this.#ticking = this.#connection.isOpen && now - this.#stateAtMs < STALL_MS;
    this.#smoother.fade(elapsedMs);
    if (!this.#ticking) this.#ticker.reset(); // the time that passes now is not caught up
    const shots = this.#ticking ? this.#runTicks(now) : [];
    if (this.#state && this.#predictor) this.#draw(this.#state, this.#predictor, shots, now);
    renderer.render(now);

    if (now - this.#viewedMs >= VIEW_INTERVAL_MS) this.#publish(now);
  };

  /** Runs the client ticks that are due. Returns every shot the player fired. */
  #runTicks(now: number): OwnShot[] {
    const predictor = this.#predictor!;
    const controls = this.#controls!.state;
    this.#absorbControlChange(predictor);

    const shots: OwnShot[] = [];
    for (let due = this.#ticker.advance(now); due > 0; due--) {
      const held = controls.take();
      const input: InputMsg = {
        seq: ++this.#seq,
        move: held.move,
        aim: this.#aim,
        actions: predictor.worthSending(held.actions),
        viewTick: Math.max(0, Math.round(this.#drawnTick)),
      };
      const accepted = predictor.apply(input);
      this.#connection.sendInput(input);
      if (accepted & Action.FIRE) {
        shots.push({ seq: input.seq, aim: input.aim });
        // Bullets are never rewound.
        if (predictor.self?.weapon === "laser") this.#rewindMs = estimateRewindTicks(predictor.tick, input.viewTick, this.#rtt.value ?? 0, this.settings.interpDelayMs) * TICK_MS;
      }
    }
    return shots;
  }

  /**
   * Between two ticks the player is drawn on the way to where the held keys lead.
   * When the keys change, that target jumps; the smoother takes up the difference, so
   * the character starts to move in this very frame but never jumps.
   */
  #absorbControlChange(predictor: Predictor): void {
    const next = this.#controls!.state.peek();
    const last = this.#drawnControls;
    if (!last || (last.move.x === next.move.x && last.move.y === next.move.y && last.actions === next.actions)) return;
    const from = this.#predictedPosition(predictor, last);
    const to = this.#predictedPosition(predictor, next);
    if (from && to) this.#smoother.absorb(from.x - to.x, from.y - to.y);
  }

  #predictedPosition(predictor: Predictor, held: HeldControls): PlayerState | undefined {
    const now = predictor.self;
    if (!this.#ticking) return now;
    const next = predictor.preview({ move: held.move, aim: this.#aim, actions: predictor.worthSending(held.actions) });
    if (!now || !next) return now;
    const { alpha } = this.#ticker;
    return { ...now, x: lerp(now.x, next.x, alpha), y: lerp(now.y, next.y, alpha) };
  }

  #draw(state: ArenaStateSnapshot, predictor: Predictor, shots: readonly OwnShot[], now: number): void {
    const renderer = this.#renderer!;
    const { selfId } = predictor;

    const remoteTick = this.#clock.tickAt(now) - this.settings.interpDelayMs / TICK_MS;
    const others = this.#buffer.sample(remoteTick);
    this.#drawnTick = others.tick;
    const players: Record<string, DrawnPlayer> = {};
    for (const [id, player] of Object.entries(others.players)) {
      // Someone who has left the room is gone at once.
      if (id === selfId || !(id in state.players)) continue;
      players[id] = { ...player, shielded: isShielded(player, others.tick), dashing: player.dashTicksLeft > 0, weapon: player.weapon };
    }

    this.#drawnControls = this.#controls!.state.peek();
    const own = this.#predictedPosition(predictor, this.#drawnControls);
    if (own) {
      const x = own.x + this.#smoother.x;
      const y = own.y + this.#smoother.y;
      const pointer = this.#controls!.pointer;
      if (pointer) {
        const target = renderer.toWorld(pointer);
        this.#aim = Math.atan2(target.y - y, target.x - x);
      }
      const aim = own.alive ? this.#aim : own.aim;
      players[selfId] = { name: "You", x, y, aim, hp: own.hp, alive: own.alive, shielded: isShielded(own, predictor.tick), dashing: own.dashTicksLeft > 0, weapon: own.weapon };
    }

    renderer.drawZone(state.zone);
    renderer.drawPickups(state.pickups, now);
    renderer.drawPlayers(players, selfId, now);
    for (const shot of shots) this.#fireOwn(players, selfId, shot, now);
    this.#remoteShots = this.#remoteShots.filter(({ shooterId, tick, aim }) => {
      if (tick > others.tick) return true;
      if (others.tick - tick <= STALE_SHOT_TICKS) this.#drawShot(players, shooterId, aim, now);
      return false;
    });
    this.#drawBullets(players, selfId, remoteTick, now);
    this.#hearReload(own, predictor.tick);
    this.#positions = Object.entries(players).map(([id, { name, x, y }]) => ({ id, name, isSelf: id === selfId, x, y }));
  }

  #fireOwn(players: Readonly<Record<string, DrawnPlayer>>, selfId: string, { seq, aim }: OwnShot, now: number): void {
    const self = players[selfId];
    if (!self) return;
    if (self.weapon === "laser") return this.#drawShot(players, selfId, aim, now);
    this.#bullets!.fire({ seq, weapon: self.weapon, x: self.x, y: self.y, aim }, now);
    this.#renderer!.gunshot(selfId, now);
    this.sounds.shot(self.weapon);
  }

  #drawBullets(players: Readonly<Record<string, DrawnPlayer>>, selfId: string, remoteTick: number, now: number): void {
    const renderer = this.#renderer!;
    const targets = Object.entries(players)
      .filter(([id, { alive }]) => id !== selfId && alive)
      .map(([, player]) => player);
    const { bullets, impacts, gunshots } = this.#bullets!.frame({ nowMs: now, remoteTick, rttMs: this.#rtt.value ?? 0 }, targets);
    renderer.drawBullets(bullets);
    for (const { shooterId, weapon } of gunshots) {
      renderer.gunshot(shooterId, now);
      this.sounds.shot(weapon, DISTANT);
    }
    for (const impact of impacts) {
      renderer.impact(impact, now);
      this.sounds.play(impact.reason, impact.concernsSelf ? 1 : DISTANT);
    }
  }

  #hearReload(self: PlayerState | undefined, tick: number): void {
    const reloading = self !== undefined && tick < self.reloadUntil;
    if (reloading !== this.#reloading && self?.alive) this.sounds.play(reloading ? "reload" : "reloaded");
    this.#reloading = reloading;
  }

  #drawShot(players: Readonly<Record<string, DrawnPlayer>>, shooterId: string, aim: number, now: number): void {
    const shooter = players[shooterId];
    if (!shooter) return;
    const targets = Object.entries(players)
      .filter(([id, { alive }]) => id !== shooterId && alive)
      .map(([, player]) => player);
    this.sounds.shot("laser", shooterId === this.#predictor!.selfId ? 1 : DISTANT);
    this.#renderer!.laser(shooter, aim, laserLength(shooter, aim, targets), shooterId, this.#predictor!.selfId, now);
  }

  #reconnecting(): GameStatus {
    return { kind: "reconnecting", secondsLeft: Math.max(0, Math.ceil((this.#reconnectDeadlineMs - performance.now()) / 1000)) };
  }

  #afterLeaving(reason: LeaveReason): GameStatus {
    // The server closes the room after the results; whatever the close looks like, the match is over.
    if (this.#state?.phase === "ended") return { kind: "finished" };
    return { kind: "lost", reason: reason === "left" ? "disconnected" : reason };
  }

  #setStatus(status: GameStatus): void {
    this.#status = status;
    this.#publish(performance.now());
  }

  #publish(now: number): void {
    this.#viewedMs = now;
    if (this.#status.kind === "reconnecting") this.#status = this.#reconnecting();
    const over = this.#status.kind === "finished" || this.#status.kind === "lost";
    this.#view = {
      status: this.#status,
      match:
        this.#state && this.#predictor && !over
          ? viewMatch(this.#state, this.#clock.latestTickAt(now), this.#predictor.selfId, this.#predictor.self, this.#predictor.tick, this.#summary)
          : this.#view.match, // as it was when the room closed
      debug: {
        rttMs: this.#rtt.value,
        serverTick: Math.floor(this.#clock.tickAt(now)),
        serverTickMs: this.#clock.serverTickMs,
        pendingInputs: this.#predictor?.pendingCount ?? 0,
        correction: this.#corrections.at(-1)?.size ?? 0,
        maxCorrection: Math.max(0, ...this.#corrections.map(({ size }) => size)),
        interpDelayMs: this.settings.interpDelayMs,
        bufferMs: this.#buffer.depthAt(this.#clock.tickAt(now) - this.settings.interpDelayMs / TICK_MS) * TICK_MS,
        underruns: this.#buffer.underruns,
        rewindMs: this.#rewindMs,
        messagesIn: this.#received.perSecond(now),
        messagesOut: this.#sent.perSecond(now),
        positions: this.#positions,
      },
    };
    for (const listener of this.#listeners) listener();
  }
}
