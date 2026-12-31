/**
 * The 3D mode in the browser (Sprints F8 to F10), against the backend's Arena3dRoom. As in
 * Classic, the player's own character is predicted, everyone else is drawn INTERP_DELAY
 * ago, and the server decides what happens. What both share is in MatchGame.
 */
import { GUNS_3D, areaAt, createWorld3d, eyeOf, isScoped, map3dById, recoilAt, recoilOffset3d, spreadOf, type PlayerInput3d, type PlayerState3d, type Vec3, type World3d } from "@pragyan0000/arena-game-core";
import { Action3d, type Arena3dStateSnapshot, type Input3dMsg, type Shot3dMsg } from "@pragyan0000/arena-protocol";
import { MatchGame, type FrameTime, type GameOptions } from "../MatchGame.js";
import { RefusedError, type Refusal } from "../access/refusal.js";
import { DISTANT } from "../audio/Sounds.js";
import { Glide } from "../netcode/Glide.js";
import { COLORS } from "../render/colors.js";
import { ammoOf, type AimView, type HitView, type MatchView } from "../view.js";
import { FpsControls } from "./FpsControls.js";
import { PositionSmoother } from "./PositionSmoother.js";
import { Predictor3d } from "./Predictor3d.js";
import { FIELD_OF_VIEW, Renderer3d, muzzleOf, type DrawnPlayer3d } from "./Renderer3d.js";
import { ShotTracks3d, type DrawnShot, type OwnShot3d } from "./ShotTracks3d.js";
import { SnapshotBuffer3d } from "./SnapshotBuffer3d.js";
import type { Look } from "./look.js";
import { ZERO, lengthOf, lerp3, minus, plus } from "./vectors.js";
import { viewMatch3d } from "./view3d.js";
import { FPS_WIRE } from "./wire.js";

/** Sounds from this far away can't be heard. */
const HEARING_DISTANCE = 2000;
/** The sniper's scope makes everything this much larger. */
const SCOPE_ZOOM = 4;
/** The view follows two thirds of the way to where the recoil has moved the gun in this time. */
const KICK_MS = 25;
const NO_KICK: Look = { yaw: 0, pitch: 0 };

export interface Game3dOptions extends GameOptions {
  readonly sensitivity: number;
}

export class Game3d extends MatchGame<Arena3dStateSnapshot, readonly Shot3dMsg[]> {
  protected override readonly buffer = new SnapshotBuffer3d();
  #selfId = "";
  /** Of the map that the first state names. */
  #world: World3d | undefined;
  readonly #smoother = new PositionSmoother();
  #sensitivity: number;
  #renderer: Renderer3d | undefined;
  #controls: FpsControls | undefined;
  #predictor: Predictor3d | undefined;
  #shots: ShotTracks3d | undefined;
  #seq = 0;
  /** The input of the last frame, to notice a change of direction. */
  #drawnInput: PlayerInput3d | undefined;
  readonly #glide = { x: new Glide(), y: new Glide(), z: new Glide() };
  /** Where the camera stands, as feet. Once the player is out it stays there. */
  #stand: Vec3 = ZERO;
  /** Whether the camera has been turned the way the player looks when they join. */
  #facing = false;
  #reloading = false;
  #hit: HitView | undefined;
  /** The server tick at which the others were drawn in the last frame. */
  #drawnTick = 0;
  /** What the recoil adds to where the player looks. Only the view has it: the server adds its own to every shot. */
  #kick = NO_KICK;
  /** Which doors were open in the last frame, to hear one move. */
  #doorsOpen: readonly boolean[] | undefined;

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
      this.#renderer = await Renderer3d.open(host);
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
    this.#selfId = selfId;
  }
  /** A map that this page doesn't have is one of a newer server (F10 AC1). */
  protected override refusalOf({ mapId }: Arena3dStateSnapshot): Refusal | undefined {
    return map3dById(mapId) ? undefined : { reason: "outdated" };
  }
  protected override onMessage(shots: readonly Shot3dMsg[]): void {
    const predictor = this.#predictor;
    if (!predictor || !this.#shots) return;
    const now = performance.now();
    for (const { shot, hits, damage, head } of this.#shots.receive(shots, predictor.doors, (id) => this.state?.players[id]?.hp ?? 0, now)) {
      // The server has fired a shot that the prediction had refused.
      if (shot) this.#showOwn(shot, now);
      if (hits.length === 0) continue;
      this.#hit = { count: (this.#hit?.count ?? 0) + 1, head, damage };
      for (const at of hits) this.#renderer?.puff(at, COLORS.danger, 4, now);
      this.sounds.play(head ? "head" : "hit");
    }
  }
  protected override onReconnected(): void {
    this.#predictor?.dropPending();
    this.#shots?.clear();
  }
  protected override onLeft(): void {
    this.#controls?.unlock();
  }

  protected override onSnapshot(snapshot: Arena3dStateSnapshot): number {
    if (!this.#world) {
      this.#world = createWorld3d(map3dById(snapshot.mapId)!);
      this.#predictor = new Predictor3d(this.#world, this.#selfId);
      this.#shots = new ShotTracks3d(this.#world, this.#selfId);
    }
    const predictor = this.#predictor!;
    this.buffer.push(snapshot);
    this.#shots!.confirm(snapshot.players[predictor.selfId]?.lastProcessedSeq ?? 0);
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
    const [controls, predictor] = [this.#controls, this.#predictor];
    if (!controls) return undefined;
    const door = predictor?.doorInReach;
    const self = predictor?.self;
    const aiming = self?.alive ? self : undefined;
    return {
      locked: controls.locked,
      hit: this.#hit,
      // From the angle to a part of the picture, which is 2 tan(half the field of view) high.
      spread: aiming ? (Math.tan(spreadOf({ ...aiming, recoil: recoilAt(GUNS_3D[aiming.weapon], aiming, predictor!.tick) }, predictor!.tick)) / (2 * Math.tan((FIELD_OF_VIEW * Math.PI) / 360))) * controls.zoom : 0,
      scoped: aiming !== undefined && isScoped(aiming, predictor!.tick),
      door: door === undefined ? undefined : predictor!.doors[door]!.open ? "close" : "open",
      area: this.#world && areaAt(this.#world.map, this.#stand),
    };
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
    this.#draw(state, predictor, controls, shots, now, elapsedMs);
  }

  /** Runs the client ticks that are due. Returns every shot the player fired. */
  #runTicks(predictor: Predictor3d, controls: FpsControls, now: number): OwnShot3d[] {
    this.#absorbTurn(predictor, controls);
    const shots: OwnShot3d[] = [];
    for (let due = this.ticker.advance(now); due > 0; due--) {
      const held = controls.take();
      const input: Input3dMsg = { seq: ++this.#seq, ...held, actions: predictor.worthSending(held.actions), viewTick: Math.max(0, Math.round(this.#drawnTick)) };
      const accepted = predictor.apply(input);
      this.connection.sendInput(input);
      if (accepted & Action3d.FIRE) shots.push({ seq: input.seq, shooter: { ...predictor.self!, yaw: input.yaw, pitch: input.pitch }, tick: predictor.tick });
    }
    return shots;
  }

  /**
   * As in Classic: a key changes at once where the player is heading, and the smoother takes up
   * the difference. So does the mouse, for somebody who runs: without this a turn would
   * swing them sideways between any two ticks.
   */
  #absorbTurn(predictor: Predictor3d, controls: FpsControls): void {
    const [last, next] = [this.#drawnInput, controls.peek()];
    if (!last || (last.move.x === next.move.x && last.move.z === next.move.z && last.actions === next.actions)) return;
    const from = this.#predictedFeet(predictor, last);
    const to = this.#predictedFeet(predictor, next);
    if (from && to) this.#smoother.absorb(minus(from, to));
  }

  /** Between two ticks the player is on the way to where the held keys lead. */
  #predictedFeet(predictor: Predictor3d, held: PlayerInput3d): Vec3 | undefined {
    const now = predictor.self;
    if (!now || !this.ticking) return now;
    const next = predictor.preview({ ...held, actions: predictor.worthSending(held.actions) });
    return next ? lerp3(now, next, this.ticker.alpha) : now;
  }

  #draw(state: Arena3dStateSnapshot, predictor: Predictor3d, controls: FpsControls, shots: readonly OwnShot3d[], now: number, elapsedMs: number): void {
    const renderer = this.#renderer!;
    const { selfId, self } = predictor;
    const { map } = this.#world!;
    const tick = predictor.tick + this.ticker.alpha;
    const others = this.buffer.sample(this.remoteTick);
    this.#drawnTick = others.tick;
    const players: Record<string, DrawnPlayer3d> = {};
    // Someone who has left the room is gone at once.
    for (const [id, player] of Object.entries(others.players)) if (id !== selfId && id in state.players) players[id] = player;

    this.#drawnInput = controls.peek();
    const feet = this.#predictedFeet(predictor, this.#drawnInput);
    if (feet && self?.alive) {
      const { x, y, z } = plus(feet, this.#smoother.offset);
      this.#stand = { x: this.#glide.x.follow(x, elapsedMs), y: this.#glide.y.follow(y, elapsedMs), z: this.#glide.z.follow(z, elapsedMs) };
    }
    // Whoever fell out of the map watches from its floor.
    else if (this.#stand.y < 0) this.#stand = { ...this.#stand, y: 0 };

    this.#followRecoil(self, tick, elapsedMs);
    controls.zoom = zoomOf(self, tick);
    const look = { yaw: controls.look.yaw + this.#kick.yaw, pitch: Math.min(Math.PI / 2, controls.look.pitch + this.#kick.pitch) };
    renderer.showMap(map);
    renderer.lookFrom({ feet: this.#stand, look, zoom: controls.zoom });
    renderer.drawPlayers(players, now);
    renderer.drawZone(state.zone, now);
    renderer.drawPickups(state.pickups, now);
    renderer.drawDoors(predictor.doors, elapsedMs);
    this.#hearDoors(predictor);
    this.#drawShots(players, shots, predictor, others.tick, now);

    // Through the scope there is no gun to see.
    const inHand = self?.alive && controls.zoom < SCOPE_ZOOM / 2 ? self : undefined;
    renderer.drawOwnGun(inHand && { weapon: inHand.weapon, reload: ammoOf(inHand, GUNS_3D[inHand.weapon], tick).reload }, now);
    this.#hearReload(self, predictor.tick);
    this.positions = [
      { id: selfId, name: "You", isSelf: true, ...this.#stand },
      ...Object.entries(players).map(([id, { name, x, y, z }]) => ({ id, name, isSelf: false, x, y, z })),
    ];
  }

  #drawShots(players: Readonly<Record<string, DrawnPlayer3d>>, own: readonly OwnShot3d[], predictor: Predictor3d, remoteTick: number, now: number): void {
    const [renderer, tracks] = [this.#renderer!, this.#shots!];
    const targets = Object.entries(players).flatMap(([id, { alive, x, y, z }]) => (alive ? [{ id, x, y, z }] : []));
    for (const shot of own) this.#showOwn(tracks.fire(shot, targets, predictor.doors, now), now);
    for (const shot of tracks.due(remoteTick, predictor.doors, now)) {
      renderer.gunshot(shot.shooterId, now);
      renderer.shot(shot, undefined, now);
      const shooter = players[shot.shooterId];
      if (shooter) this.sounds.shot(shot.weapon, ...this.#heardFrom(shooter));
      const nearest = shot.impacts[0];
      if (nearest) this.sounds.play(nearest.on === "player" ? "hit" : "wall", ...this.#heardFrom(nearest.at));
    }
    renderer.drawMarks(tracks.marks);
  }

  /** Seen and heard in the frame of the click (F10 AC2). */
  #showOwn(shot: DrawnShot, now: number): void {
    const { look } = this.#controls!;
    this.#renderer!.shot(shot, muzzleOf(eyeOf(this.#stand), { yaw: look.yaw + this.#kick.yaw, pitch: look.pitch + this.#kick.pitch }, shot.weapon), now);
    this.#renderer!.gunshot(undefined, now);
    this.sounds.shot(shot.weapon);
    const nearest = shot.impacts.find(({ on }) => on === "solid");
    if (nearest) this.sounds.play("wall", ...this.#heardFrom(nearest.at));
  }

  /** The view climbs with the gun, so that the middle of the screen is where the next shot goes. */
  #followRecoil(self: PlayerState3d | undefined, tick: number, elapsedMs: number): void {
    const target = self?.alive ? recoilOffset3d(self.weapon, recoilAt(GUNS_3D[self.weapon], self, tick)) : NO_KICK;
    const left = Math.exp(-elapsedMs / KICK_MS);
    this.#kick = { yaw: target.yaw + (this.#kick.yaw - target.yaw) * left, pitch: target.pitch + (this.#kick.pitch - target.pitch) * left };
  }

  #hearDoors({ doors }: Predictor3d): void {
    const open = doors.map((door) => door.open);
    this.#world!.map.doors.forEach(({ min, max }, i) => {
      if (!this.#doorsOpen || this.#doorsOpen[i] === open[i]) return;
      this.sounds.play("door", ...this.#heardFrom(lerp3(min, max, 0.5)));
      this.#shots!.clearMarksOn({ min, max });
    });
    this.#doorsOpen = open;
  }

  /** How loud something is, and from which side it comes. */
  #heardFrom(source: Vec3): readonly [volume: number, pan: number] {
    const { yaw } = this.#controls!.look;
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

/** Grows while the scope goes up. */
function zoomOf(self: PlayerState3d | undefined, tick: number): number {
  const scope = self && GUNS_3D[self.weapon].scope;
  if (!scope || !self.alive || self.scopedSince === 0) return 1;
  return 1 + (SCOPE_ZOOM - 1) * Math.min(1, Math.max(0, (tick - self.scopedSince) / scope.ticks));
}
