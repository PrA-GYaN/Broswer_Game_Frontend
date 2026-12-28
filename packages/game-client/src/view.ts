/**
 * What the page shows around the canvas: connection, HUD, results and the debug
 * numbers. Everything about the match comes from the server's state (F4-T03).
 */
import { DASH_COOLDOWN_TICKS, FIRE_INTERVAL_TICKS, MAX_HP, SHIELD_COOLDOWN_TICKS, TICK_RATE, isOutsideZone, isShielded, type PlayerState } from "@pragyan0000/arena-game-core";
import type { ArenaStateSnapshot, MatchPhase } from "@pragyan0000/arena-protocol";
import { colorOf, COLORS } from "./render/colors.js";
import { playerName } from "./names.js";

export type GameStatus =
  | { readonly kind: "connecting" }
  | { readonly kind: "connected" }
  /** The connection dropped. The slot is held for `secondsLeft` more. */
  | { readonly kind: "reconnecting"; readonly secondsLeft: number }
  /** The match is over and its room has closed. */
  | { readonly kind: "finished" }
  /** Out of the room before the end of the match. */
  | { readonly kind: "lost"; readonly reason: "slot-lost" | "kicked" | "server-restart" | "disconnected" }
  | { readonly kind: "failed" }
  /** The page is older than the server: it has to be reloaded. */
  | { readonly kind: "outdated" };

export interface AbilityView {
  /** 0 when ready, down from 1 just after use. */
  readonly cooldown: number;
  readonly secondsLeft: number;
}

export interface SelfView {
  readonly hp: number;
  readonly maxHp: number;
  readonly alive: boolean;
  readonly shielded: boolean;
  readonly outsideZone: boolean;
  readonly fire: AbilityView;
  readonly dash: AbilityView;
  readonly shield: AbilityView;
}

export interface ScoreRow {
  readonly id: string;
  readonly name: string;
  /** CSS colour, the same as in the arena. */
  readonly color: string;
  readonly isSelf: boolean;
  /** False once eliminated or gone. */
  readonly inPlay: boolean;
  readonly eliminations: number;
  readonly score: number;
  /** 1 is the best, and equal players share one. 0 until the match has ended. */
  readonly placement: number;
}

export interface MatchView {
  readonly phase: MatchPhase;
  /** Until the phase ends, rounded up. */
  readonly secondsLeft: number;
  readonly players: number;
  readonly self: SelfView | undefined;
  /** Until the safe zone shrinks. Undefined after the last time. */
  readonly zoneShrinksIn: number | undefined;
  /** Best first. Empty until the match starts. */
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
  readonly positions: ReadonlyArray<{ readonly id: string; readonly isSelf: boolean; readonly x: number; readonly y: number }>;
}

export interface GameView {
  readonly status: GameStatus;
  /** The last state received. Stays after the room has closed, so that the results can still be read. */
  readonly match: MatchView | undefined;
  readonly debug: DebugView | undefined;
}

const secondsUntil = (tick: number, now: number) => Math.max(0, Math.ceil((tick - now) / TICK_RATE));

/**
 * `tick` is the server's current tick as estimated. `self` is the predicted player,
 * so that the cooldowns react at once; their HP is always the server's.
 */
export function viewMatch(state: ArenaStateSnapshot, tick: number, selfId: string, self: PlayerState | undefined, predictedTick: number): MatchView {
  const { zone, phase } = state;
  return {
    phase,
    secondsLeft: secondsUntil(state.phaseEndsAt, tick),
    players: Object.keys(state.players).length,
    self: self && {
      hp: self.hp,
      maxHp: MAX_HP,
      alive: self.alive,
      shielded: isShielded(self, predictedTick),
      outsideZone: phase === "playing" && self.alive && isOutsideZone(zone, self),
      fire: ability(self.fireReadyAt, predictedTick, FIRE_INTERVAL_TICKS),
      dash: ability(self.dashReadyAt, predictedTick, DASH_COOLDOWN_TICKS),
      shield: ability(self.shieldReadyAt, predictedTick, SHIELD_COOLDOWN_TICKS),
    },
    zoneShrinksIn: phase === "playing" && zone.shrinksAt > 0 ? secondsUntil(zone.shrinksAt, tick) : undefined,
    scores: Object.entries(state.scores)
      .map(([id, { eliminations, score, placement }]) => ({
        id,
        name: id === selfId ? "You" : playerName(id),
        color: `#${(id === selfId ? COLORS.self : colorOf(id)).toString(16).padStart(6, "0")}`,
        isSelf: id === selfId,
        inPlay: state.players[id]?.alive ?? false,
        eliminations,
        score,
        placement,
      }))
      .sort((a, b) => a.placement - b.placement || b.score - a.score || (a.id < b.id ? -1 : 1)),
  };
}

function ability(readyAt: number, tick: number, cooldownTicks: number): AbilityView {
  const left = Math.max(0, readyAt - tick);
  return { cooldown: Math.min(1, left / cooldownTicks), secondsLeft: left / TICK_RATE };
}
