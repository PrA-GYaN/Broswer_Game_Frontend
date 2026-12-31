import { ARENA_HEIGHT, ARENA_WIDTH, LASER_RANGE, MAX_HP, PICKUP_RADIUS, PLAYER_RADIUS, gunOf, type WeaponId } from "@pragyan0000/arena-game-core";
import type { ArenaStateSnapshot, PickupKind } from "@pragyan0000/arena-protocol";
import { Application, Container, Graphics, Text } from "pixi.js";
import type { DrawnBullet, Impact } from "../netcode/BulletTracks.js";
import type { ArenaRenderer } from "./ArenaRenderer.js";
import { HostSize } from "./HostSize.js";
import { ZoneEdge } from "./ZoneEdge.js";
import { COLORS, colorOf } from "./colors.js";
import { fitArena, toWorld, type Viewport } from "./viewport.js";
import { BULLET_LOOKS, WEAPON_LOOKS } from "./weapons.js";

/** What is drawn of one player this frame. */
export interface DrawnPlayer {
  /** Shown below them. A bot's has its label already. */
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly aim: number;
  readonly hp: number;
  readonly alive: boolean;
  readonly shielded: boolean;
  readonly dashing: boolean;
  readonly weapon: WeaponId;
}

const LASER_MS = 140;
const GHOST_MS = 180;
const HIT_FLASH_MS = 150;
const IMPACT_MS = 160;
const MUZZLE_MS = 50;
/** The barrel is back in place after this. */
const KICK_MS = 110;
const GRID = 100;
/** Room a player's name needs below them. */
const LABEL_SPACE = 50;
/** Wide enough to cover the arena from the edge of any zone. */
const OUTSIDE_WIDTH = 2000;

interface Effect {
  readonly view: Container;
  readonly startMs: number;
  readonly durationMs: number;
}

/**
 * Draws the arena with PixiJS (F1-T01, F1-T02, F4-T01, F4-T02, F4-T04, F4-T05).
 * It draws what it is given, in world units, and decides nothing.
 */
export class Renderer implements ArenaRenderer {
  readonly #room: HostSize;
  readonly #app = new Application();
  readonly #world = new Container();
  readonly #zone = new Graphics();
  readonly #nextZone = new Graphics();
  readonly #pickups = new Container();
  readonly #bullets = new Graphics();
  readonly #effects = new Container();
  readonly #players = new Container();
  readonly #playerViews = new Map<string, PlayerView>();
  readonly #pickupViews = new Map<string, Graphics>();
  #running: Effect[] = [];
  #zoneKey = "";
  readonly #zoneEdge = new ZoneEdge();
  #viewport: Viewport = { scale: 1, left: 0, top: 0 };

  private constructor(host: HTMLElement) {
    this.#room = new HostSize(host);
  }

  static async create(host: HTMLElement): Promise<Renderer> {
    const renderer = new Renderer(host);
    await renderer.#app.init({
      preference: "webgl",
      background: COLORS.border,
      width: host.clientWidth,
      height: host.clientHeight,
      antialias: true,
      autoDensity: true,
      resolution: window.devicePixelRatio || 1,
      autoStart: false,
    });
    renderer.#build();
    host.appendChild(renderer.canvas);
    return renderer;
  }

  get canvas(): HTMLCanvasElement {
    return this.#app.canvas;
  }

  #build(): void {
    const floor = new Graphics().rect(0, 0, ARENA_WIDTH, ARENA_HEIGHT).fill(COLORS.floor);
    for (let x = GRID; x < ARENA_WIDTH; x += GRID) floor.moveTo(x, 0).lineTo(x, ARENA_HEIGHT);
    for (let y = GRID; y < ARENA_HEIGHT; y += GRID) floor.moveTo(0, y).lineTo(ARENA_WIDTH, y);
    floor.stroke({ width: 1, color: COLORS.grid });
    const wall = new Graphics().rect(0, 0, ARENA_WIDTH, ARENA_HEIGHT).stroke({ width: 4, color: COLORS.wall, alignment: 1 });
    // The zone can be larger than the arena, so everything is cut off at the walls.
    const mask = new Graphics().rect(0, 0, ARENA_WIDTH, ARENA_HEIGHT).fill(0xffffff);
    this.#world.mask = mask;
    this.#world.addChild(mask, floor, this.#zone, this.#nextZone, this.#pickups, this.#bullets, this.#effects, this.#players, wall);
    this.#app.stage.addChild(this.#world);
  }

  /** Fits the arena to the window. Call it first in every frame. */
  layout(): void {
    const { width, height } = this.#room;
    // Resizing makes a new drawing buffer, even at the same size, so only when it has changed.
    if (width !== this.#app.screen.width || height !== this.#app.screen.height) this.#app.renderer.resize(width, height);
    this.#viewport = fitArena(width, height);
    this.#world.scale.set(this.#viewport.scale);
    this.#world.position.set(this.#viewport.left, this.#viewport.top);
  }

  toWorld(point: { readonly x: number; readonly y: number }): { x: number; y: number } {
    return toWorld(this.#viewport, point);
  }

  drawZone({ x, y, radius: now, nextRadius }: ArenaStateSnapshot["zone"], nowMs: number): void {
    const radius = this.#zoneEdge.radiusAt(now, nowMs);
    const key = `${x},${y},${radius},${nextRadius}`;
    if (key === this.#zoneKey) return;
    this.#zoneKey = key;
    this.#zone.clear();
    this.#nextZone.clear();
    if (radius <= 0) return;
    this.#zone
      .circle(x, y, radius + OUTSIDE_WIDTH / 2)
      .stroke({ width: OUTSIDE_WIDTH, color: COLORS.danger, alpha: 0.22 })
      .circle(x, y, radius)
      .stroke({ width: 4, color: COLORS.zoneEdge });
    if (nextRadius > 0) this.#nextZone.circle(x, y, nextRadius).stroke({ width: 2, color: COLORS.nextZone, alpha: 0.35 });
  }

  drawPickups(pickups: ArenaStateSnapshot["pickups"], nowMs: number): void {
    syncViews(this.#pickupViews, pickups, (_id, { kind, x, y }) => {
      const view = drawPickup(kind);
      view.position.set(x, y);
      this.#pickups.addChild(view);
      return view;
    });
    for (const view of this.#pickupViews.values()) view.scale.set(1 + Math.sin(nowMs / 250) * 0.06);
  }

  drawPlayers(players: Readonly<Record<string, DrawnPlayer>>, selfId: string, nowMs: number): void {
    syncViews(this.#playerViews, players, (id, { name, weapon }) => {
      const view = new PlayerView(id === selfId ? COLORS.self : colorOf(id), name, id === selfId, weapon);
      this.#players.addChild(view);
      return view;
    });
    for (const [id, player] of Object.entries(players)) {
      const view = this.#playerViews.get(id)!;
      view.update(player, nowMs);
      if (player.dashing) this.#addEffect(ghost(player, view.color), nowMs, GHOST_MS);
    }
  }

  laser(from: { readonly x: number; readonly y: number }, aim: number, length: number, shooterId: string, selfId: string, nowMs: number): void {
    const color = shooterId === selfId ? COLORS.self : colorOf(shooterId);
    const start = Math.min(PLAYER_RADIUS, length);
    const view = new Graphics().moveTo(start, 0).lineTo(length, 0).stroke({ width: 9, color, alpha: 0.35, cap: "round" });
    view.moveTo(start, 0).lineTo(length, 0).stroke({ width: 3, color: 0xffffff, cap: "round" });
    view.position.set(from.x, from.y);
    view.rotation = aim;
    this.#addEffect(view, nowMs, LASER_MS);
  }

  /** The flash and the recoil of a gun. */
  gunshot(shooterId: string, nowMs: number): void {
    const shooter = this.#playerViews.get(shooterId);
    if (!shooter) return;
    shooter.kick(nowMs);
    const { length, width } = WEAPON_LOOKS[shooter.weapon];
    const flash = new Graphics().poly([0, -width, width * 2.2, 0, 0, width]).fill({ color: COLORS.muzzle, alpha: 0.9 });
    flash.position.set(shooter.x + Math.cos(shooter.aim) * length, shooter.y + Math.sin(shooter.aim) * length);
    flash.rotation = shooter.aim;
    this.#addEffect(flash, nowMs, MUZZLE_MS);
  }

  drawBullets(bullets: readonly DrawnBullet[]): void {
    this.#bullets.clear();
    for (const { x, y, angle, flown, weapon } of bullets) {
      const { radius, trail } = BULLET_LOOKS[weapon];
      const length = Math.min(trail, flown);
      this.#bullets
        .moveTo(x - Math.cos(angle) * length, y - Math.sin(angle) * length)
        .lineTo(x, y)
        .stroke({ width: radius * 1.5, color: COLORS.muzzle, alpha: 0.35, cap: "round" })
        .circle(x, y, radius)
        .fill(COLORS.bullet);
    }
  }

  impact({ x, y, weapon, reason }: Impact, nowMs: number): void {
    const color = reason === "hit" ? COLORS.danger : reason === "blocked" ? COLORS.shield : COLORS.muzzle;
    const size = BULLET_LOOKS[weapon].impact;
    const view = new Graphics().circle(0, 0, size).fill({ color, alpha: 0.35 }).circle(0, 0, size * 0.45).fill(color);
    view.position.set(x, y);
    this.#addEffect(view, nowMs, IMPACT_MS);
  }

  render(nowMs: number): void {
    this.#running = this.#running.filter(({ view, startMs, durationMs }) => {
      const left = 1 - (nowMs - startMs) / durationMs;
      if (left <= 0) view.destroy();
      else view.alpha = left;
      return left > 0;
    });
    this.#app.render();
  }

  destroy(): void {
    this.#room.dispose();
    this.#app.destroy({ removeView: true }, { children: true });
  }

  #addEffect(view: Container, startMs: number, durationMs: number): void {
    this.#effects.addChild(view);
    this.#running.push({ view, startMs, durationMs });
  }
}

class PlayerView extends Container {
  readonly color: number;
  readonly #body = new Container();
  readonly #barrel = new Graphics();
  readonly #disc = new Graphics();
  readonly #shield = new Graphics();
  readonly #hp = new Graphics();
  readonly #label: Text;
  #shownHp = -1;
  #hitAt = -Infinity;
  #kickedAt = -Infinity;
  aim = 0;

  constructor(color: number, name: string, isSelf: boolean, readonly weapon: WeaponId) {
    super();
    this.color = color;
    if (isSelf) this.#body.addChild(new Graphics().moveTo(PLAYER_RADIUS, 0).lineTo(gunOf({ weapon })?.range ?? LASER_RANGE, 0).stroke({ width: 1, color, alpha: 0.18 }));
    const { length, width } = WEAPON_LOOKS[weapon];
    this.#barrel.roundRect(8, -width / 2, length, width, 3).fill(0xd6def5);
    this.#disc.circle(0, 0, PLAYER_RADIUS).fill(0xffffff).circle(0, 0, PLAYER_RADIUS - 1).stroke({ width: 2, color: 0x000000, alpha: 0.35 });
    this.#body.addChild(this.#barrel, this.#disc);
    this.#shield
      .circle(0, 0, PLAYER_RADIUS + 9)
      .fill({ color: COLORS.shield, alpha: 0.18 })
      .stroke({ width: 3, color: COLORS.shield });
    this.#label = new Text({ text: name, style: { fontFamily: "system-ui, sans-serif", fontSize: 15, fontWeight: "600", fill: color }, resolution: 2 });
    this.#label.anchor.set(0.5, 0);
    this.#hp.position.set(-PLAYER_RADIUS, -PLAYER_RADIUS - 18);
    this.addChild(this.#body, this.#shield, this.#hp, this.#label);
  }

  kick(nowMs: number): void {
    this.#kickedAt = nowMs;
  }

  update({ x, y, aim, hp, alive, shielded }: DrawnPlayer, nowMs: number): void {
    this.position.set(x, y);
    this.aim = aim;
    this.#body.rotation = aim;
    this.#barrel.x = -WEAPON_LOOKS[this.weapon].kick * Math.max(0, 1 - (nowMs - this.#kickedAt) / KICK_MS);
    // Below the player, or above them where the arena ends.
    this.#label.y = y > ARENA_HEIGHT - LABEL_SPACE ? -PLAYER_RADIUS - 40 : PLAYER_RADIUS + 8;
    if (this.#shownHp !== hp) {
      if (hp < this.#shownHp) this.#hitAt = nowMs;
      this.#shownHp = hp;
      this.#hp.clear().rect(0, 0, 2 * PLAYER_RADIUS, 6).fill({ color: COLORS.hpBack, alpha: 0.6 });
      if (hp > 0) this.#hp.rect(1, 1, (2 * PLAYER_RADIUS - 2) * (hp / MAX_HP), 4).fill(hp > 50 ? COLORS.health : hp > 25 ? COLORS.cooldownReset : COLORS.danger);
    }
    this.#disc.tint = !alive ? COLORS.dead : nowMs - this.#hitAt < HIT_FLASH_MS ? COLORS.danger : this.color;
    this.#shield.visible = alive && shielded;
    this.#hp.visible = alive;
    this.alpha = alive ? 1 : 0.5;
  }
}

function ghost({ x, y }: DrawnPlayer, color: number): Graphics {
  return new Graphics().circle(x, y, PLAYER_RADIUS).fill({ color, alpha: 0.18 });
}

function drawPickup(kind: PickupKind): Graphics {
  const color = kind === "health" ? COLORS.health : COLORS.cooldownReset;
  const view = new Graphics().circle(0, 0, PICKUP_RADIUS).fill({ color, alpha: 0.2 }).stroke({ width: 2, color });
  if (kind === "health") return view.rect(-2.5, -8, 5, 16).rect(-8, -2.5, 16, 5).fill(color);
  return view.poly([2, -10, -6, 2, -1, 2, -2, 10, 6, -2, 1, -2]).fill(color);
}

/** Makes a view for everything new in `current` and destroys those whose thing is gone. */
function syncViews<V extends Container, T>(views: Map<string, V>, current: Readonly<Record<string, T>>, make: (id: string, item: T) => V): void {
  for (const [id, view] of views) {
    if (id in current) continue;
    view.destroy({ children: true });
    views.delete(id);
  }
  for (const [id, item] of Object.entries(current)) if (!views.has(id)) views.set(id, make(id, item));
}
