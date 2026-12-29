/**
 * Who the player is to the game server (F5-T03 to F5-T06): their session, their
 * display name, and the game tokens they join with.
 *
 * - A guest's session token is kept in the browser's storage and sent as a bearer
 *   token, straight to the game server.
 * - Somebody who signed in with Google or GitHub has a session cookie on the website's
 *   own domain, which scripts can't read. Their requests go to the website, which
 *   forwards /api/* to the game server.
 *
 * Tokens stay in here: never log them, and never put them in a URL.
 */
import { displayNameSchema, gameTokenResponseSchema, roomLookupResponseSchema, type RoomLookupResponse } from "@pragyan0000/arena-protocol";
import { accepted, jsonOf, request } from "./http.js";
import { RefusedError, refusalOfResponse } from "./refusal.js";

const STORAGE_KEY = "arena.player";
/** A game token is replaced this long before it expires, so that it is still valid when the join arrives. */
const TOKEN_MARGIN_MS = 30_000;

export const SIGN_IN_PROVIDERS = ["google", "github"] as const;
export type SignInProvider = (typeof SIGN_IN_PROVIDERS)[number];

export interface Player {
  readonly name: string;
  /** Signed in with Google or GitHub. */
  readonly account: boolean;
  /** Whether they have confirmed their name. Until then it is one the server made up. */
  readonly named: boolean;
  /** Names an account in the address of its profile. Guests have none. */
  readonly username?: string;
}

/** `session` is a guest's bearer token. An account has none: its cookie is out of our reach. */
type Stored = { readonly session?: string; readonly name: string; readonly named: boolean; readonly username?: string };

/** The part of localStorage that is used. */
export type PlayerStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface PlayerAccessOptions {
  /** http:// or https:// origin of the game server. */
  readonly gameServer: string;
  readonly storage: PlayerStorage;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

/** The chosen name isn't allowed. The message says why, and is written for the player. */
export class NameRefusedError extends Error {
  override readonly name = "NameRefusedError";
}

/** What joining a room needs from PlayerAccess. */
export type JoinAccess = Pick<PlayerAccess, "gameToken" | "renewGameToken" | "findRoom">;

export class PlayerAccess {
  readonly #gameServer: string;
  readonly #storage: PlayerStorage;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  /** In memory too, for browsers that don't allow storage. */
  #stored: Stored | undefined;
  #token: { readonly value: string; readonly expiresAtMs: number } | undefined;
  /** The sign-in under way, so that the pages and a join share one guest. */
  #signingIn: Promise<Stored> | undefined;

  constructor({ gameServer, storage, fetch: send = (...args) => globalThis.fetch(...args), now = Date.now }: PlayerAccessOptions) {
    this.#gameServer = gameServer;
    this.#storage = storage;
    this.#fetch = send;
    this.#now = now;
    this.#stored = this.#load();
  }

  /** The player as far as it is known without asking the server. */
  get known(): Player | undefined {
    return this.#stored && playerOf(this.#stored);
  }

  /** The player. Somebody new becomes a guest. */
  async player(): Promise<Player> {
    return playerOf(await this.#session());
  }

  /** Changes the display name. Rejects with NameRefusedError if it isn't allowed. */
  async setName(raw: string): Promise<Player> {
    const parsed = displayNameSchema.safeParse(raw);
    if (!parsed.success) throw new NameRefusedError(`The name ${parsed.error.issues[0]!.message}.`);
    const name = parsed.data;
    if ((await this.#session()).name !== name) {
      const response = await this.#authorised("/api/auth/update-user", { name });
      if (!response.ok) {
        const body = (await jsonOf(response)) as { code?: unknown; message?: unknown } | undefined;
        if (body?.code === "INVALID_DISPLAY_NAME") throw new NameRefusedError(String(body.message));
        throw new RefusedError(refusalOfResponse(response.status, body));
      }
      this.#token = undefined; // it carries the old name
    }
    const stored = { ...(await this.#session()), name, named: true };
    this.#store(stored);
    return playerOf(stored);
  }

  /** A game token that is valid for at least another 30 s. */
  async gameToken(): Promise<string> {
    if (this.#token && this.#token.expiresAtMs - this.#now() > TOKEN_MARGIN_MS) return this.#token.value;
    const { token, expiresAt } = gameTokenResponseSchema.parse(await accepted(await this.#authorised("/api/game-token")));
    this.#token = { value: token, expiresAtMs: Date.parse(expiresAt) };
    return token;
  }

  /** For when the server has refused the last one. */
  renewGameToken(): Promise<string> {
    this.#token = undefined;
    return this.gameToken();
  }

  /** The id of the private room with this code, and the mode it plays. */
  async findRoom(code: string): Promise<RoomLookupResponse> {
    const response = await this.#request(`${this.#gameServer}/api/rooms/${encodeURIComponent(code)}`, {
      headers: { authorization: `Bearer ${await this.gameToken()}` },
      credentials: "omit",
    });
    const room = roomLookupResponseSchema.safeParse(await accepted(response));
    // The server is of another version than this page.
    if (!room.success) throw new RefusedError({ reason: "outdated" });
    return room.data;
  }

  /**
   * The address to send the player to, to sign in. They come back to `returnTo`, or to `failedTo`.
   * A guest is named with their session token, so that their matches and rating move to the account (F6-T05).
   */
  async signInUrl(provider: SignInProvider, returnTo: string, failedTo: string): Promise<string> {
    const response = await this.#viaWebsite("/api/auth/sign-in/social", { provider, callbackURL: returnTo, errorCallbackURL: failedTo }, this.#stored?.session);
    const { url } = (await accepted(response)) as { url?: unknown };
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) throw new RefusedError({ reason: "unavailable" });
    return url;
  }

  /** Back from signing in: the player is now the account whose cookie the browser has. */
  async completeSignIn(): Promise<Player> {
    const body = await accepted(await this.#request("/api/auth/get-session", { credentials: "same-origin" }));
    const { name, username } = (body as { user?: { name?: unknown; username?: unknown } } | null)?.user ?? {};
    if (typeof name !== "string") throw new RefusedError({ reason: "unauthorized" });
    this.#token = undefined;
    const stored = { name, named: true, ...(typeof username === "string" && { username }) };
    this.#store(stored);
    return playerOf(stored);
  }

  /** Ends an account's session here. The next player() is a new guest. */
  async signOut(): Promise<void> {
    await accepted(await this.#viaWebsite("/api/auth/sign-out", {}));
    this.#forget();
  }

  /** Sends a request as the player. If their session has ended, they go on as a new guest, once. */
  async #authorised(path: string, body?: object): Promise<Response> {
    const session = await this.#session();
    const response = await this.#send(session, path, body);
    if (response.status !== 401) return response;
    // Unless another request has already replaced it.
    if (this.#stored === session) this.#replaceEnded(session);
    return this.#send(await this.#session(), path, body);
  }

  /** Signing in ends the guest's session in every tab. Another tab then has the account in the storage already. */
  #replaceEnded(ended: Stored): void {
    const current = this.#load();
    if (!current || current.session === ended.session) return this.#forget();
    this.#stored = current;
    this.#token = undefined;
  }

  #send({ session }: Stored, path: string, body?: object): Promise<Response> {
    if (session === undefined) return this.#viaWebsite(path, body);
    return this.#request(`${this.#gameServer}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${session}`, ...(body && { "content-type": "application/json" }) },
      ...(body && { body: JSON.stringify(body) }),
      credentials: "omit",
    });
  }

  #viaWebsite(path: string, body?: object, session?: string): Promise<Response> {
    return this.#request(path, {
      method: "POST",
      headers: { ...(session !== undefined && { authorization: `Bearer ${session}` }), ...(body && { "content-type": "application/json" }) },
      ...(body && { body: JSON.stringify(body) }),
      credentials: "same-origin",
    });
  }

  async #session(): Promise<Stored> {
    if (this.#stored) return this.#stored;
    this.#signingIn ??= this.#signInAsGuest().finally(() => (this.#signingIn = undefined));
    return this.#signingIn;
  }

  async #signInAsGuest(): Promise<Stored> {
    const response = await this.#request(`${this.#gameServer}/api/auth/sign-in/anonymous`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
      credentials: "omit",
    });
    const body = (await accepted(response)) as { user?: { name?: unknown } } | undefined;
    const session = response.headers.get("set-auth-token");
    const name = body?.user?.name;
    if (!session || typeof name !== "string") throw new RefusedError({ reason: "unavailable" });
    const stored = { session, name, named: false };
    this.#store(stored);
    return stored;
  }

  #request(url: string, init: RequestInit): Promise<Response> {
    return request(this.#fetch, url, init);
  }

  #load(): Stored | undefined {
    try {
      const { session, name, named, username } = JSON.parse(this.#storage.getItem(STORAGE_KEY) ?? "null") as Partial<Stored>;
      if (typeof name !== "string" || (session !== undefined && typeof session !== "string")) return undefined;
      return { ...(session !== undefined && { session }), name, named: named === true, ...(typeof username === "string" && { username }) };
    } catch {
      return undefined; // nothing stored, not ours, or no access to the storage
    }
  }

  #store(stored: Stored): void {
    this.#stored = stored;
    try {
      this.#storage.setItem(STORAGE_KEY, JSON.stringify(stored));
    } catch {
      // Full or not allowed: the player is a guest until the page is closed.
    }
  }

  #forget(): void {
    this.#stored = undefined;
    this.#token = undefined;
    try {
      this.#storage.removeItem(STORAGE_KEY);
    } catch {
      // As above.
    }
  }
}

function playerOf({ session, name, named, username }: Stored): Player {
  return { name, account: session === undefined, named, ...(username !== undefined && { username }) };
}
