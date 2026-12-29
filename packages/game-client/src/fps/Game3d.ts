/**
 * The 3D mode in the browser (Sprints F8 and F9), against the backend's Arena3dRoom. As in
 * Classic, the player's own character is predicted, everyone else is drawn INTERP_DELAY
 * ago, and the server decides what happens. What both share is in MatchGame.
 */
import { ARENA_3D, EYE_HEIGHT, GUNS_3D, createWorld3d, type PlayerInput3d, type PlayerState3d, type Vec3 } from "@pragyan0000/arena-game-core";
import { Action3d, type Arena3dStateSnapshot, type BulletEnd3d, type BulletStart3d, type Input3dMsg } from "@pragyan0000/arena-protocol";
import { MatchGame, type FrameTime, type GameOptions } from "../MatchGame.js";
import { RefusedError } from "../access/refusal.js";
import { DISTANT } from "../audio/Sounds.js";
import { ammoOf, type AimView, type MatchView } from "../view.js";
import { BulletTracks3d } from "./BulletTracks3d.js";
import { FpsControls } from "./FpsControls.js";
import { PositionSmoother } from "./PositionSmoother.js";
import { Predictor3d } from "./Predictor3d.js";
import { Renderer3d, muzzleOf, type DrawnPlayer3d } from "./Renderer3d.js";
import { SnapshotBuffer3d } from "./SnapshotBuffer3d.js";
import type { Look } from "./look.js";
import { ZERO, lengthOf, lerp3, minus, plus } from "./vectors.js";
import { viewMatch3d } from "./view3d.js";
import { FPS_WIRE } from "./wire.js";

/** Sounds from this far away can't be heard. */
const HEARING_DISTANCE = 1400;

export interface Game3dOptions extends GameOptions {
  readonly sensitivity: number;
}

interface OwnShot {
  readonly seq: number;
  readonly look: Look;
}

export class Game3d extends MatchGame<Arena3dStateSnapshot, BulletStart3d, BulletEnd3d> {
  protected override readonly buffer = new SnapshotBuffer3d();
  readonly #world = createWorld3d(ARENA_3D);
  readonly #smoother = new PositionSmoother();
  #sensitivity: number;
  #renderer: Renderer3d | undefined;
  #controls: FpsControls | undefined;
  #predictor: Predictor3d | undefined;
  #bullets: BulletTracks3d | undefined;
  #seq = 0;
  /** The keys and the input of the last frame, to notice a change of the keys. */
  #drawnKeys = "";
  #drawnInput: PlayerInput3d | undefined;
  /** Where the camera stands, as feet. Once the player is out it stays there. */
  #stand: Vec3 = ZERO;
  /** Whether the camera has been turned the way the player looks when they join. */
  #facing = false;
  #reloading = false;
  #hits = 0;

  constructor({ sensitivity, ...options }: Game3dOptions) {
    super(options, FPS_WIRE);
    this.#sensitivity = sensitivity;
  }

  set sensitivity(value: number) {
    this.#sensitivity = value;
    if (this.#controls) this.#controls.sensitivity = value;
  }

  /** Gives the mouse and the keys to the player. Must be called from a click. */
  takeControl(): void {
    this.#controls?.lock();
  }

  protected override get pendingInputs(): number {
    return this.#predictor?.pendingCount ?? 0;
  }

  protected override async open(host: HTMLElement): Promise<Renderer3d> {
    try {
      this.#renderer = new Renderer3d(host, ARENA_3D);
    } catch (error) {
      console.warn("Could not draw in 3D:", error);
      throw new RefusedError({ reason: "no_webgl" });
    }
    this.#controls = new FpsControls(this.#renderer.canvas, () => this.publish(performance.now()));
    this.#controls.sensitivity = this.#sensitivity;
    return this.#renderer;
  }
  protected override close(): void {
    this.#controls?.dispose();
  }

  protected override onJoined(selfId: string): void {
    this.#predictor = new Predictor3d(this.#world, selfId);
    this.#bullets = new BulletTracks3d(this.#world, selfId);
  }
  protected override onBulletsStarted(bullets: readonly BulletStart3d[]): void {
    this.#bullets?.start(bullets, performance.now());
  }
  protected override onBulletsEnded(bullets: readonly BulletEnd3d[]): void {
    this.#bullets?.end(bullets);
  }
  protected override onReconnected(): void {
    this.#predictor?.dropPending();
    this.#bullets?.clear();
  }
  protected override onLeft(): void {
    this.#controls?.unlock();
  }

  protected override onSnapshot(snapshot: Arena3dStateSnapshot): number {
    const predictor = this.#predictor!;
    this.buffer.push(snapshot);
    this.#bullets?.confirm(snapshot.players[predictor.selfId]?.lastProcessedSeq ?? 0);
    const jump = predictor.reconcile(snapshot);
    this.#smoother.absorb(jump);
    // The mouse is needed for the results.
    if (snapshot.phase === "ended" && this.state?.phase !== "ended") this.#controls?.unlock();
    return lengthOf(jump);
  }

  protected override viewOf(state: Arena3dStateSnapshot, now: number): MatchView | undefined {
    const predictor = this.#predictor;
    return predictor && viewMatch3d(state, this.clock.latestTickAt(now), predictor.selfId, predictor.self, predictor.tick, this.summary);
  }
  protected override aimView(): AimView | undefined {
    return this.#controls && { locked: this.#controls.locked, hits: this.#hits };
  }

  protected override update({ now, elapsedMs }: FrameTime): void {
    this.#smoother.fade(elapsedMs);
    const { state } = this;
    const [predictor, controls] = [this.#predictor, this.#controls];
    if (!state || !predictor || !controls) return;
    if (!this.#facing && predictor.self) {
      controls.look = { yaw: predictor.self.yaw, pitch: 0 };
      this.#facing = true;
    }
    const shots = this.ticking ? this.#runTicks(predictor, controls, now) : [];
    this.#draw(state, predictor, controls, shots, now);
  }

  /** Runs the client ticks that are due. Returns every shot the player fired. */
  #runTicks(predictor: Predictor3d, controls: FpsControls, now: number): OwnShot[] {
    this.#absorbKeyChange(predictor, controls);
    const shots: OwnShot[] = [];
    for (let due = this.ticker.advance(now); due > 0; due--) {
      const held = controls.take();
      const input: Input3dMsg = { seq: ++this.#seq, ...held, actions: predictor.worthSending(held.actions) };
      const accepted = predictor.apply(input);
      this.connection.sendInput(input);
      if (accepted & Action3d.FIRE) shots.push({ seq: input.seq, look: { yaw: input.yaw, pitch: input.pitch } });
    }
    return shots;
  }

  /** As in Classic: a key changes at once where the player is heading, and the smoother takes up the difference. */
  #absorbKeyChange(predictor: Predictor3d, controls: FpsControls): void {
    if (!this.#drawnInput || controls.pressed === this.#drawnKeys) return;
    const from = this.#predictedFeet(predictor, this.#drawnInput);
    const to = this.#predictedFeet(predictor, controls.peek());
    if (from && to) this.#smoother.absorb(minus(from, to));
  }

  /** Between two ticks the player is on the way to where the held keys lead. */
  #predictedFeet(predictor: Predictor3d, held: PlayerInput3d): Vec3 | undefined {
    const now = predictor.self;
    if (!now || !this.ticking) return now;
    const next = predictor.preview({ ...held, actions: predictor.worthSending(held.actions) });
    return next ? lerp3(now, next, this.ticker.alpha) : now;
  }

  #draw(state: Arena3dStateSnapshot, predictor: Predictor3d, controls: FpsControls, shots: readonly OwnShot[], now: number): void {
    const renderer = this.#renderer!;
    const { selfId, self } = predictor;
    const { look } = controls;
    const remoteTick = this.remoteTickAt(now);

    const others = this.buffer.sample(remoteTick);
    const players: Record<string, DrawnPlayer3d> = {};
    // Someone who has left the room is gone at once.
    for (const [id, player] of Object.entries(others.players)) if (id !== selfId && id in state.players) players[id] = player;

    this.#drawnKeys = controls.pressed;
    this.#drawnInput = controls.peek();
    const feet = this.#predictedFeet(predictor, this.#drawnInput);
    if (feet && self?.alive) this.#stand = plus(feet, this.#smoother.offset);
    // Whoever fell out of the map watches from its floor.
    else if (this.#stand.y < 0) this.#stand = { ...this.#stand, y: 0 };
    renderer.lookFrom(this.#stand, look);
    renderer.drawPlayers(players, now);
    renderer.drawZone(state.zone);
    renderer.drawPickups(state.pickups, now);
    if (self) for (const shot of shots) this.#fire(self, shot, now);
    this.#drawBullets(players, look, remoteTick, now);

    renderer.drawOwnGun(self?.alive ? { weapon: self.weapon, reload: ammoOf(self, GUNS_3D[self.weapon], predictor.tick + this.ticker.alpha).reload } : undefined, now);
    this.#hearReload(self, predictor.tick);
    this.positions = [
      { id: selfId, name: "You", isSelf: true, ...this.#stand },
      ...Object.entries(players).map(([id, { name, x, y, z }]) => ({ id, name, isSelf: false, x, y, z })),
    ];
  }

  #fire({ weapon }: PlayerState3d, { seq, look }: OwnShot, now: number): void {
    const eye = { ...this.#stand, y: this.#stand.y + EYE_HEIGHT };
    this.#bullets!.fire({ seq, weapon, eye, muzzle: muzzleOf(eye, look, weapon), look }, now);
    this.#renderer!.gunshot(undefined, now);
    this.sounds.shot(weapon);
  }

  #drawBullets(players: Readonly<Record<string, DrawnPlayer3d>>, look: Look, remoteTick: number, now: number): void {
    const renderer = this.#renderer!;
    const targets = Object.values(players).filter(({ alive }) => alive);
    const { bullets, impacts, gunshots } = this.#bullets!.frame({ nowMs: now, remoteTick, rttMs: this.rtt.value ?? 0 }, targets);
    renderer.drawBullets(bullets);
    for (const { shooterId, weapon } of gunshots) {
      renderer.gunshot(shooterId, now);
      const shooter = players[shooterId];
      if (shooter) this.sounds.shot(weapon, ...this.#heardFrom(shooter, look));
    }
    for (const impact of impacts) {
      renderer.impact(impact, now);
      const isOwnHit = impact.own && impact.reason === "hit";
      if (isOwnHit) this.#hits++;
      // A hit of the player's own is worth hearing at any distance.
      this.sounds.play(impact.reason, ...(isOwnHit ? ([1, 0] as const) : this.#heardFrom(impact.at, look)));
    }
  }

  /** How loud something is, and from which side it comes. */
  #heardFrom(source: Vec3, { yaw }: Look): readonly [volume: number, pan: number] {
    const away = minus(source, this.#stand);
    const distance = lengthOf(away);
    const right = -Math.sin(yaw) * away.x + Math.cos(yaw) * away.z;
    // Next to the player it comes from everywhere.
    return [2 * DISTANT * Math.max(0, 1 - distance / HEARING_DISTANCE) ** 2, (0.8 * right) / Math.max(100, distance)];
  }

  #hearReload(self: PlayerState3d | undefined, tick: number): void {
    const reloading = self !== undefined && tick < self.reloadUntil;
    if (reloading !== this.#reloading && self?.alive) this.sounds.play(reloading ? "reload" : "reloaded");
    this.#reloading = reloading;
  }
}
