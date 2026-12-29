/** Leaderboards, profiles, matches and live numbers from the game server. */
import { ReadApi } from "@arena/game-client/access";
import { gameServerHttpUrl } from "./game-server-url";
import { GAME_SERVER_URL } from "./player-access";

export const readApi = new ReadApi({ gameServer: gameServerHttpUrl(GAME_SERVER_URL) ?? "" });
