/** Sessions, names, game tokens and refusals. Without the game itself, so that every page can load it. */
export { API_ERRORS, DISPLAY_NAME_MAX, DISPLAY_NAME_MIN, roomCodeSchema, roomSharePath } from "@pragyan0000/arena-protocol";
export { NameRefusedError, PlayerAccess, SIGN_IN_PROVIDERS, type JoinAccess, type Player, type PlayerAccessOptions, type PlayerStorage, type SignInProvider } from "./PlayerAccess.js";
export { RefusedError, refusalOfJoin, type Refusal, type RefusalReason } from "./refusal.js";
