/**
 * What the page shows around the canvas: connection, HUD, results and the debug
 * numbers. Everything about the match comes from the server's state (F4-T03).
 */
import { DASH_COOLDOWN_TICKS, MAX_HP, SHIELD_COOLDOWN_TICKS, TICK_RATE, fireIntervalOf, gunOf, isOutsideZone, isShielded, type GunProfile, type PlayerState } from "@pragyan0000/arena-game-core";
import type { ArenaStateSnapshot, MatchPhase, MatchSummary, Weapon } from "@pragyan0000/arena-protocol";
import { colorOf, COLORS } from "./render/colors.js";
import type { Refusal } from "./access/refusal.js";

export type GameStatus =
  | { readonly kind: "connecting" }
  | { readonly kind: "connected" }
  /** The connection dropped. The slot is held for `secondsLeft` more. */
  | { readonly kind: "reconnecting"; readonly secondsLeft: number }
  /** The match is over and its room has closed. */
  | { readonly kind: "finished" }
  /** Out of the room before the end of the match. */
  | { readonly kind: "lost"; readonly reason: "slot-lost" | "kicked" | "server-restart" | "disconnected" }
  /** Not let in, or no answer. */
  | { readonly kind: "refused"; readonly refusal: Refusal };

export interface AbilityView {
  /** 0 when ready, down from 1 just after use. */
  readonly cooldown: number;
  readonly secondsLeft: number;
}

export interface AmmoView {
  /** Shots left in the magazine. 0 while reloading. */
  readonly left: number;
  readonly magazine: number;
  /** From 0 to 1 while reloading, otherwise undefined. */
  readonly reload: number | undefined;
}

export interface SelfView {
  readonly hp: number;
  readonly maxHp: number;
  readonly alive: boolean;
  readonly shielded: boolean;
  readonly outsideZone: boolean;
  readonly weapon: Weapon;
  /** Undefined for the laser, which needs none. */
  readonly ammo: AmmoView | undefined;
  readonly fire: AbilityView;
  /** Undefined in the 3D mode, which has none. */
  readonly dash: AbilityView | undefined;
  /** Undefined for a player with a gun, who has none. */
  readonly shield: AbilityView | undefined;
}

export interface ScoreRow {
  readonly id: string;
  /** A bot's starts with "[BOT] ". */
  readonly name: string;
  readonly bot: boolean;
  /** CSS colour, the same as in the arena. */
  readonly color: string;
  readonly isSelf: boolean;
  /** False once eliminated or gone. */
  readonly inPlay: boolean;
  readonly eliminations: number;
  readonly score: number;
  readonly damageDealt: number;
  /** Undefined for someone who has left, until the summary of the match arrives. */
  readonly weapon: Weapon | undefined;
  /** 1 is the best, and equal players share one. 0 until the match has ended. */
  readonly placement: number;
}

export interface MatchView {
  readonly phase: MatchPhase;
  /** For the link to its summary. Empty until the match starts. */
  readonly matchId: string;
  /** Until the phase ends, rounded up. */
  readonly secondsLeft: number;
  /** Without the bots. */
  readonly humans: number;
  /** The phase has no end yet: a room without bots waits for a second player. */
  readonly needsPlayer: boolean;
  readonly botsEnabled: boolean;
  /** For inviting others to a private room. Empty in a public one. */
  readonly roomCode: string;
  /** Undefined in Classic, which has only one map. */
  readonly mapName: string | undefined;
  readonly self: SelfView | undefined;
  /** Until the safe zone shrinks. Undefined after the last time. */
  readonly zoneShrinksIn: number | undefined;
  /** Best first, with everyone who left. Empty until the match starts. */
  readonly scores: readonly ScoreRow[];
}

export interface DebugView {
  readonly rttMs: number | undefined;
  readonly serverTick: number;
  readonly serverTickMs: number | undefined;
  readonly pendingInputs: number;
  readonly correction: number;
  readonly maxCorrection: number;
  readonly interpDelayMs: number;
  readonly bufferMs: number;
  readonly underruns: number;
  readonly rewindMs: number | undefined;
  readonly messagesIn: number;
  readonly messagesOut: number;
  /** Where each player is drawn, by session id. */
  readonly positions: ReadonlyArray<{ readonly id: string; readonly name: string; readonly isSelf: boolean; readonly x: number; readonly y: number; readonly z?: number }>;
}

export interface GameView {
  readonly status: GameStatus;
  /** The last state received. Stays after the room has closed, so that the results can still be read. */
  readonly match: MatchView | undefined;
  readonly debug: DebugView | undefined;
  /** Only in the 3D mode. */
  readonly aim?: AimView | undefined;
}

export interface AimView {
  /** Whether the mouse and the keys control the player. */
  readonly locked: boolean;
  /** The latest shot of theirs that the server says has hit somebody. */
  readonly hit: HitView | undefined;
  /** How far from the middle of the screen the next shot can go, as a part of the screen's height. */
  readonly spread: number;
  /** Whether they look through the sniper's scope. */
  readonly scoped: boolean;
  /** What the use key would do to the door they stand at. Undefined: there is none in reach. */
  readonly door: "open" | "close" | undefined;
  /** The name of the part of the map they are in. Undefined where it has none. */
  readonly area: string | undefined;
}

export interface HitView {
  /** Counts the hits, to tell one from the next. */
  readonly count: number;
  readonly head: boolean;
  /** HP it took, of everybody it hit. */
  readonly damage: number;
}

/** What the states of both modes have in common. */
export interface MatchState extends Pick<ArenaStateSnapshot, "serverTick" | "phase" | "phaseEndsAt" | "matchId" | "botsEnabled" | "roomCode" | "scores"> {
  readonly zone: { readonly shrinksAt: number };
  readonly players: Readonly<Record<string, { readonly bot: boolean; readonly alive: boolean; readonly weapon: Weapon }>>;
}

const secondsUntil = (tick: number, now: number) => Math.max(0, Math.ceil((tick - now) / TICK_RATE));

/**
 * Classic. `tick` is the server's current tick as estimated. `self` is the predicted player,
 * so that the cooldowns react at once; their HP is always the server's.
 * Once the match has ended, the scores are the ones of its `summary`.
 */
export function viewMatch(state: ArenaStateSnapshot, tick: number, selfId: string, self: PlayerState | undefined, predictedTick: number, summary?: MatchSummary): MatchView {
  return viewMatchWith(
    self && {
      ...armed(self, predictedTick),
      hp: self.hp,
      maxHp: MAX_HP,
      alive: self.alive,
      shielded: isShielded(self, predictedTick),
      outsideZone: state.phase === "playing" && self.alive && isOutsideZone(state.zone, self),
      dash: ability(self.dashReadyAt, predictedTick, DASH_COOLDOWN_TICKS),
    },
    state,
    tick,
    selfId,
    summary,
  );
}

/** Everything but the player's own numbers, which depend on the mode. */
export function viewMatchWith(self: SelfView | undefined, state: MatchState, tick: number, selfId: string, summary?: MatchSummary): MatchView {
  const { zone, phase } = state;
  return {
    phase,
    matchId: state.matchId,
    secondsLeft: secondsUntil(state.phaseEndsAt, tick),
    humans: Object.values(state.players).filter(({ bot }) => !bot).length,
    needsPlayer: phase === "waiting" && state.phaseEndsAt === 0,
    botsEnabled: state.botsEnabled,
    roomCode: state.roomCode,
    mapName: undefined,
    self,
    zoneShrinksIn: phase === "playing" && zone.shrinksAt > 0 ? secondsUntil(zone.shrinksAt, tick) : undefined,
    scores: results(state, summary)
      .map(({ id, name, bot, eliminations, score, damageDealt, placement, weapon }) => ({
        id,
        weapon: weapon ?? state.players[id]?.weapon,
        name: id === selfId ? "You" : name,
        bot,
        color: `#${(id === selfId ? COLORS.self : colorOf(id)).toString(16).padStart(6, "0")}`,
        isSelf: id === selfId,
        inPlay: state.players[id]?.alive ?? false,
        eliminations,
        score,
        damageDealt,
        placement,
      }))
      .sort((a, b) => a.placement - b.placement || b.score - a.score || (a.id < b.id ? -1 : 1)),
  };
}

function results(state: MatchState, summary: MatchSummary | undefined): ReadonlyArray<{ readonly id: string; readonly weapon?: Weapon } & MatchState["scores"][string]> {
  if (state.phase === "ended" && summary?.matchId === state.matchId) return summary.participants;
  return Object.entries(state.scores).map(([id, score]) => ({ id, ...score }));
}

/** What depends on the player's weapon. */
function armed(self: PlayerState, tick: number): Pick<SelfView, "weapon" | "ammo" | "fire" | "shield"> {
  const { weapon } = self;
  const gun = gunOf(self);
  const fire = ability(self.fireReadyAt, tick, fireIntervalOf(weapon));
  if (!gun) return { weapon, ammo: undefined, fire, shield: ability(self.shieldReadyAt, tick, SHIELD_COOLDOWN_TICKS) };
  return { weapon, ammo: ammoOf(self, gun, tick), fire, shield: undefined };
}

export function ammoOf({ ammo, reloadUntil }: Pick<PlayerState, "ammo" | "reloadUntil">, gun: Pick<GunProfile, "magazine" | "reloadTicks">, tick: number): AmmoView {
  const reloading = tick < reloadUntil;
  return {
    left: reloading ? 0 : reloadUntil > 0 ? gun.magazine : ammo,
    magazine: gun.magazine,
    reload: reloading ? 1 - (reloadUntil - tick) / gun.reloadTicks : undefined,
  };
}

export function ability(readyAt: number, tick: number, cooldownTicks: number): AbilityView {
  const left = Math.max(0, readyAt - tick);
  return { cooldown: Math.min(1, left / cooldownTicks), secondsLeft: left / TICK_RATE };
}
