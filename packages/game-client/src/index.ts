/**
 * game-client: the game in the browser (SRS §6). PixiJS renderer, input,
 * prediction, interpolation and the latency simulator. The rules come from
 * game-core and the messages from protocol, both published by the backend.
 *
 * It needs a browser: load it with a client-only dynamic import.
 */
export { DEFAULT_INTERP_DELAY_MS, parseSettings, type ClientSettings, type LatencySettings } from "./config.js";
export { Game } from "./Game.js";
export type { GameOptions } from "./MatchGame.js";
export type { JoinTarget } from "./net/ArenaConnection.js";
export type { AbilityView, AimView, AmmoView, DebugView, GameStatus, GameView, HitView, MatchView, ScoreRow, SelfView } from "./view.js";
