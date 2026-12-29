/** The player's session and game tokens, for every page. Browser only. */
import { PlayerAccess } from "@arena/game-client/access";
import { gameServerHttpUrl } from "./game-server-url";

export const GAME_SERVER_URL = process.env.NEXT_PUBLIC_GAME_SERVER_URL || "ws://localhost:2567";

export const access = new PlayerAccess({
  gameServer: gameServerHttpUrl(GAME_SERVER_URL) ?? "",
  storage: {
    // Looked up at each use: where storage is blocked, already the property throws.
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
    removeItem: (key) => window.localStorage.removeItem(key),
  },
});
