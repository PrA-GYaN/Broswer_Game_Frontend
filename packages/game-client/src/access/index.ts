/** Sessions, names, game tokens, refusals and the read APIs. Without the game itself, so that every page can load it. */
export {
  API_ERRORS,
  DISPLAY_NAME_MAX,
  DISPLAY_NAME_MIN,
  LEADERBOARD_PERIODS,
  roomCodeSchema,
  roomSharePath,
  type LeaderboardPeriod,
  type LeaderboardResponse,
  type MatchDetail,
  type MatchHistoryResponse,
  type ProfileResponse,
  type StatsResponse,
} from "@pragyan0000/arena-protocol";
export { NameRefusedError, PlayerAccess, SIGN_IN_PROVIDERS, type JoinAccess, type Player, type PlayerAccessOptions, type PlayerStorage, type SignInProvider } from "./PlayerAccess.js";
export { RefusedError, refusalOfJoin, type Refusal, type RefusalReason } from "./refusal.js";
export { DEFAULT_WEAPON, WEAPONS, weaponSchema, type Weapon } from "@pragyan0000/arena-protocol";
export { ReadApi, type ReadApiOptions } from "./ReadApi.js";
