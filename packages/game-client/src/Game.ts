/**
 * Classic in the browser (SRS §7): puts the connection, the controls, the netcode and
 * the renderer together. What it shares with the 3D mode is in MatchGame.
 *
 * Every display frame it
 *   1. runs the client ticks that are due: one input each, predicted at once and sent;
 *   2. draws the player's own character where it is predicted to be;
 *   3. draws everyone else where they were INTERP_DELAY ago, from the server's states.
 */
import { TICK_MS, isShielded, type PlayerState } from "@pragyan0000/arena-game-core";
import { Action, type ArenaStateSnapshot, type InputMsg } from "@pragyan0000/arena-protocol";
import { MatchGame, type FrameTime, type GameOptions } from "./MatchGame.js";
import { Controls, type HeldControls } from "./input/Controls.js";
import { CLASSIC_WIRE, type BulletsMessage } from "./net/wire.js";
import { DISTANT } from "./audio/Sounds.js";
import { BulletTracks } from "./netcode/BulletTracks.js";
import { CorrectionSmoother } from "./netcode/CorrectionSmoother.js";
import { Glide } from "./netcode/Glide.js";
import { Predictor } from "./netcode/Predictor.js";
import { SnapshotBuffer, lerp } from "./netcode/SnapshotBuffer.js";
import { estimateRewindTicks, laserLength, shotsBetween, type RemoteShot } from "./netcode/shots.js";
import { Renderer, type DrawnPlayer } from "./render/Renderer.js";
import { viewMatch, type MatchView } from "./view.js";

/** A shot that would be shown later than this (after a stall) isn't shown at all. */
const STALE_SHOT_TICKS = 10;

/** A shot the player fired in this frame, as predicted. */
interface OwnShot {
  readonly seq: number;
  readonly aim: number;
}

export class Game extends MatchGame<ArenaStateSnapshot, BulletsMessage> {
  protected override readonly buffer = new SnapshotBuffer();
  readonly #smoother = new CorrectionSmoother();
  readonly #glide = { x: new Glide(), y: new Glide() };
  #renderer: Renderer | undefined;
  #controls: Controls | undefined;
  #predictor: Predictor | undefined;
  #bullets: BulletTracks | undefined;
  #seq = 0;
  #aim = 0;
  /** What the last frame was drawn with, to notice a change of the controls. */
  #drawnControls: HeldControls | undefined;
  /** The server tick at which the other players were drawn in the last frame. */
  #drawnTick = 0;
  #remoteShots: RemoteShot[] = [];
  /** Whether the player was reloading in the last frame, to hear it begin and end. */
  #reloading = false;

  constructor(options: GameOptions) {
    super(options, CLASSIC_WIRE);
  }

  protected override get pendingInputs(): number {
    return this.#predictor?.pendingCount ?? 0;
  }

  protected override async open(host: HTMLElement): Promise<Renderer> {
    this.#renderer = await Renderer.create(host);
    this.#controls = new Controls(this.#renderer.canvas);
    return this.#renderer;
  }
  protected override close(): void {
    this.#controls?.dispose();
  }

  protected override onJoined(selfId: string): void {
    this.#predictor = new Predictor(selfId);
    this.#bullets = new BulletTracks(selfId);
  }
  protected override onMessage(message: BulletsMessage): void {
    if ("started" in message) this.#bullets?.start(message.started, performance.now());
    else this.#bullets?.end(message.ended);
  }
  protected override onReconnected(): void {
    this.#predictor?.dropPending();
    this.#remoteShots = [];
    this.#bullets?.clear();
  }

  protected override onSnapshot(snapshot: ArenaStateSnapshot): number {
    const predictor = this.#predictor!;
    this.buffer.push(snapshot);
    this.#remoteShots.push(...shotsBetween(this.state, snapshot, predictor.selfId));
    this.#bullets?.confirm(snapshot.players[predictor.selfId]?.lastProcessedSeq ?? 0);
    const { dx, dy, size } = predictor.reconcile(snapshot);
    this.#smoother.absorb(dx, dy);
    return size;
  }

  protected override update({ now, elapsedMs }: FrameTime): void {
    this.#smoother.fade(elapsedMs);
    const shots = this.ticking ? this.#runTicks(now) : [];
    if (this.state && this.#predictor) this.#draw(this.state, this.#predictor, shots, now, elapsedMs);
  }

  protected override viewOf(state: ArenaStateSnapshot, now: number): MatchView | undefined {
    const predictor = this.#predictor;
    return predictor && viewMatch(state, this.clock.latestTickAt(now), predictor.selfId, predictor.self, predictor.tick, this.summary);
  }

  /** Runs the client ticks that are due. Returns every shot the player fired. */
  #runTicks(now: number): OwnShot[] {
    const predictor = this.#predictor!;
    const controls = this.#controls!.state;
    this.#absorbControlChange(predictor);

    const shots: OwnShot[] = [];
    for (let due = this.ticker.advance(now); due > 0; due--) {
      const held = controls.take();
      const input: InputMsg = {
        seq: ++this.#seq,
        move: held.move,
        aim: this.#aim,
        actions: predictor.worthSending(held.actions),
        viewTick: Math.max(0, Math.round(this.#drawnTick)),
      };
      const accepted = predictor.apply(input);
      this.connection.sendInput(input);
      if (accepted & Action.FIRE) {
        shots.push({ seq: input.seq, aim: input.aim });
        // Bullets are never rewound.
        if (predictor.self?.weapon === "laser") this.rewindMs = estimateRewindTicks(predictor.tick, input.viewTick, this.rtt.value ?? 0, this.settings.interpDelayMs) * TICK_MS;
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
    if (!this.ticking) return now;
    const next = predictor.preview({ move: held.move, aim: this.#aim, actions: predictor.worthSending(held.actions) });
    if (!now || !next) return now;
    const { alpha } = this.ticker;
    return { ...now, x: lerp(now.x, next.x, alpha), y: lerp(now.y, next.y, alpha) };
  }

  #draw(state: ArenaStateSnapshot, predictor: Predictor, shots: readonly OwnShot[], now: number, elapsedMs: number): void {
    const renderer = this.#renderer!;
    const { selfId } = predictor;

    const { remoteTick } = this;
    const others = this.buffer.sample(remoteTick);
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
      const x = this.#glide.x.follow(own.x + this.#smoother.x, elapsedMs);
      const y = this.#glide.y.follow(own.y + this.#smoother.y, elapsedMs);
      const pointer = this.#controls!.pointer;
      if (pointer) {
        const target = renderer.toWorld(pointer);
        this.#aim = Math.atan2(target.y - y, target.x - x);
      }
      const aim = own.alive ? this.#aim : own.aim;
      players[selfId] = { name: "You", x, y, aim, hp: own.hp, alive: own.alive, shielded: isShielded(own, predictor.tick), dashing: own.dashTicksLeft > 0, weapon: own.weapon };
    }

    renderer.drawZone(state.zone, now);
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
    this.positions = Object.entries(players).map(([id, { name, x, y }]) => ({ id, name, isSelf: id === selfId, x, y }));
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
    const { bullets, impacts, gunshots } = this.#bullets!.frame({ nowMs: now, remoteTick, rttMs: this.rtt.value ?? 0 }, targets);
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
}
