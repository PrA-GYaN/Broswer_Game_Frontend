/** Guest sessions, game tokens, names and sign-in (F5-T03 to F5-T06). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { NameRefusedError, PlayerAccess, type PlayerStorage } from "../src/access/PlayerAccess.js";
import { redactTokens } from "../src/access/redact.js";

const SERVER = "https://game.example";
const START = Date.parse("2026-12-28T12:00:00.000Z");

/** The parts of the game server that PlayerAccess talks to. */
class FakeServer {
  now = START;
  readonly calls: string[] = [];
  /** Sessions that are still good. */
  readonly sessions = new Map<string, string>();
  cookieSession: string | undefined;
  /** The bearer token of the last sign-in with a provider. */
  upgrading: string | undefined;
  /** Answers instead of the server, by path. */
  readonly overrides = new Map<string, () => Response>();
  #guests = 0;
  #tokens = 0;

  readonly fetch = (async (input: string, init: RequestInit = {}) => {
    const direct = input.startsWith(SERVER);
    const path = direct ? input.slice(SERVER.length) : input;
    const headers = new Headers(init.headers);
    this.calls.push(`${direct ? "server" : "website"} ${init.method ?? "GET"} ${path}`);
    const override = this.overrides.get(path);
    if (override) return override();
    const bearer = headers.get("authorization")?.slice("Bearer ".length);
    const name = direct ? this.sessions.get(bearer ?? "") : this.cookieSession;
    const signedOut = () => Response.json({ error: "unauthorized", message: "Sign in first." }, { status: 401 });
    if (path === "/api/auth/sign-in/anonymous") {
      const session = `session-${++this.#guests}`;
      this.sessions.set(session, `Guest-${this.#guests}`);
      return Response.json({ user: { name: `Guest-${this.#guests}` } }, { headers: { "set-auth-token": session } });
    }
    if (path === "/api/auth/get-session") return Response.json(name ? { user: { name, username: `${name.toLowerCase()}-123456` } } : null);
    if (path === "/api/auth/update-user") {
      if (!name) return Response.json({ code: "UNAUTHORIZED", message: "Unauthorized" }, { status: 401 });
      const wanted = (JSON.parse(init.body as string) as { name: string }).name;
      if (wanted === "Rude") return Response.json({ code: "INVALID_DISPLAY_NAME", message: "This name is not allowed." }, { status: 400 });
      if (direct) this.sessions.set(bearer!, wanted);
      else this.cookieSession = wanted;
      return Response.json({ status: true });
    }
    if (path === "/api/game-token") {
      if (!name) return signedOut();
      return Response.json({ token: `token-${++this.#tokens}-${name}`, expiresAt: new Date(this.now + 5 * 60_000).toISOString() });
    }
    if (path === "/api/rooms/ABC234") return bearer?.startsWith("token-") ? Response.json({ roomId: "room-1", mode: "fps" }) : signedOut();
    if (path === "/api/auth/sign-in/social") {
      this.upgrading = bearer;
      return Response.json({ url: "https://accounts.example/authorize", redirect: true });
    }
    if (path === "/api/auth/sign-out") return Response.json({ success: true });
    return Response.json({ error: "not_found", message: "There is nothing here." }, { status: 404 });
  }) as typeof fetch;

  count(path: string): number {
    return this.calls.filter((call) => call.endsWith(` ${path}`)).length;
  }
}

function memoryStorage(): PlayerStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>();
  return { items, getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value), removeItem: (key) => void items.delete(key) };
}

function setup(storage: PlayerStorage = memoryStorage(), server = new FakeServer()) {
  return { server, storage, access: new PlayerAccess({ gameServer: SERVER, storage, fetch: server.fetch, now: () => server.now }) };
}

describe("guest session", () => {
  it("starts one for a new visitor, once, however many ask at the same time", async () => {
    const { server, access } = setup();
    expect(access.known).toBeUndefined();
    const [player] = await Promise.all([access.player(), access.player(), access.gameToken()]);
    expect(player).toEqual({ name: "Guest-1", account: false, named: false });
    expect(server.count("/api/auth/sign-in/anonymous")).toBe(1);
  });

  it("uses the same one on the next visit", async () => {
    const { server, storage, access } = setup();
    await access.setName("Nova");
    const next = setup(storage, server).access;
    expect(next.known).toEqual({ name: "Nova", account: false, named: true });
    await next.gameToken();
    expect(server.count("/api/auth/sign-in/anonymous")).toBe(1);
  });

  it("works without storage, and with rubbish in it", async () => {
    const refuse = () => {
      throw new Error("denied");
    };
    expect(await setup({ getItem: refuse, setItem: refuse, removeItem: refuse }).access.gameToken()).toBe("token-1-Guest-1");
    for (const rubbish of ["{", "null", "7", '{"session":5,"name":"x"}', '{"session":"s"}']) {
      expect(setup({ ...memoryStorage(), getItem: () => rubbish }).access.known).toBeUndefined();
    }
  });

  it("tries again after a sign-in that failed", async () => {
    const { server, access } = setup();
    server.overrides.set("/api/auth/sign-in/anonymous", () => Response.json({ error: "rate_limited", message: "Too many requests. Try again in 40 s." }, { status: 429 }));
    await expect(access.player()).rejects.toMatchObject({ refusal: { reason: "rate_limited", message: "Too many requests. Try again in 40 s." } });
    server.overrides.clear();
    expect((await access.player()).name).toBe("Guest-1");
  });
});

describe("game token", () => {
  it("is used again while it is valid, and replaced shortly before it expires", async () => {
    const { server, access } = setup();
    expect(await access.gameToken()).toBe("token-1-Guest-1");
    server.now += 4 * 60_000;
    expect(await access.gameToken()).toBe("token-1-Guest-1");
    server.now += 31_000;
    expect(await access.gameToken()).toBe("token-2-Guest-1");
  });

  it("is replaced at once when the server has refused it", async () => {
    const { access } = setup();
    await access.gameToken();
    expect(await access.renewGameToken()).toBe("token-2-Guest-1");
  });

  it("starts a new guest when the session has ended, but only once", async () => {
    const { server, access } = setup();
    await access.setName("Nova");
    server.sessions.clear();
    expect(await access.gameToken()).toBe("token-1-Guest-2");
    expect(access.known).toMatchObject({ name: "Guest-2", named: false });

    server.overrides.set("/api/game-token", () => Response.json({ error: "unauthorized", message: "Sign in first." }, { status: 401 }));
    await expect(access.renewGameToken()).rejects.toMatchObject({ refusal: { reason: "unauthorized" } });
    expect(server.count("/api/auth/sign-in/anonymous")).toBe(3);
  });

  it.each([
    [403, { error: "banned", message: "This player is banned." }, { reason: "banned", message: "This player is banned." }],
    [429, { error: "rate_limited", message: "Too many requests." }, { reason: "rate_limited", message: "Too many requests." }],
    [503, { error: "unavailable", message: "Later." }, { reason: "unavailable", message: "Later." }],
    [502, undefined, { reason: "unavailable" }],
  ])("reports a %i, and keeps the session", async (status, body, refusal) => {
    const { server, access } = setup();
    await access.player();
    server.overrides.set("/api/game-token", () => (body ? Response.json(body, { status }) : new Response("Bad gateway", { status })));
    await expect(access.gameToken()).rejects.toMatchObject({ refusal });
    expect(access.known?.name).toBe("Guest-1");
  });

  it("says so when there is no answer", async () => {
    const access = new PlayerAccess({ gameServer: SERVER, storage: memoryStorage(), fetch: () => Promise.reject(new TypeError("Failed to fetch")) });
    await expect(access.gameToken()).rejects.toMatchObject({ refusal: { reason: "unreachable" } });
  });
});

describe("display name", () => {
  it("is checked here first, with the reason", async () => {
    const { server, access } = setup();
    for (const [name, reason] of [["No", /at least 3/], ["x".repeat(17), /at most 16/], ["[BOT] Rex", /letters A to Z/], ["1234", /at least one letter/]] as const) {
      const refused = access.setName(name);
      await expect(refused).rejects.toThrow(NameRefusedError);
      await expect(refused).rejects.toThrow(reason);
    }
    expect(server.calls).toEqual([]);
  });

  it("shows the server's reason, and another name can be tried", async () => {
    const { access } = setup();
    await expect(access.setName("Rude")).rejects.toThrow("This name is not allowed.");
    expect(await access.setName("  Nova   Prime ")).toEqual({ name: "Nova Prime", account: false, named: true });
  });

  it("gets a new game token, since the name is in it", async () => {
    const { access } = setup();
    await access.gameToken();
    await access.setName("Nova");
    expect(await access.gameToken()).toBe("token-2-Nova");
  });

  it("asks the server nothing when the name stays the same", async () => {
    const { server, access } = setup();
    await access.setName("Guest-1");
    expect(access.known?.named).toBe(true);
    expect(server.count("/api/auth/update-user")).toBe(0);
  });

  it("is given to the new guest when the session has ended", async () => {
    const { server, access } = setup();
    await access.player();
    server.sessions.clear();
    await access.setName("Nova");
    expect(await access.gameToken()).toBe("token-1-Nova");
  });
});

describe("private room lookup", () => {
  it("sends the game token, not the session", async () => {
    expect(await setup().access.findRoom("ABC234")).toEqual({ roomId: "room-1", mode: "fps" });
  });
  it.each(["code_unknown", "code_expired", "room_full", "room_started", "room_closed", "code_invalid"])("reports %s", async (error) => {
    const { server, access } = setup();
    server.overrides.set("/api/rooms/XYZ789", () => Response.json({ error, message: "Why." }, { status: 410 }));
    await expect(access.findRoom("XYZ789")).rejects.toMatchObject({ refusal: { reason: error, message: "Why." } });
  });
});

describe("Google and GitHub accounts", () => {
  it("go through the website, without a bearer token", async () => {
    const { server, storage, access } = setup();
    expect(await access.signInUrl("google", "/play?signin=done", "/play?signin=failed")).toBe("https://accounts.example/authorize");
    server.cookieSession = "Ada";
    expect(await access.completeSignIn()).toEqual({ name: "Ada", account: true, named: true, username: "ada-123456" });
    await access.setName("Ada L");
    expect(await access.gameToken()).toBe("token-1-Ada L");
    expect(server.calls.every((call) => call.startsWith("website "))).toBe(true);
    expect(setup(storage, server).access.known).toEqual({ name: "Ada L", account: true, named: true, username: "ada-123456" });
    expect(server.upgrading).toBeUndefined();
  });
  it("tell the server which guest signs in, so that their matches and rating come along (F6-T05)", async () => {
    const { server, access } = setup();
    await access.player();
    await access.signInUrl("github", "/play?signin=done", "/play?signin=failed");
    expect(server.upgrading).toBe("session-1");
    expect(server.calls.at(-1)).toBe("website POST /api/auth/sign-in/social");
  });
  it("replace the guest in other tabs too, whose session has ended", async () => {
    const { server, storage, access: tab } = setup();
    await tab.gameToken();
    const other = setup(storage, server).access;
    server.cookieSession = "Ada";
    await other.completeSignIn();
    server.sessions.clear();
    expect(await tab.renewGameToken()).toBe("token-2-Ada");
    expect(tab.known).toMatchObject({ name: "Ada", account: true });
    expect(setup(storage, server).access.known).toMatchObject({ name: "Ada", account: true });
    expect(server.count("/api/auth/sign-in/anonymous")).toBe(1);
  });
  it("don't replace the guest when the sign-in didn't work", async () => {
    const { access } = setup();
    await access.player();
    await expect(access.completeSignIn()).rejects.toMatchObject({ refusal: { reason: "unauthorized" } });
    expect(access.known).toMatchObject({ name: "Guest-1", account: false });
  });
  it("only sends the player to a web address", async () => {
    const { server, access } = setup();
    server.overrides.set("/api/auth/sign-in/social", () => Response.json({ url: "javascript:alert(1)" }));
    await expect(access.signInUrl("github", "/play", "/play")).rejects.toMatchObject({ refusal: { reason: "unavailable" } });
  });
  it("become a guest again after signing out", async () => {
    const { server, access } = setup();
    server.cookieSession = "Ada";
    await access.completeSignIn();
    await access.signOut();
    expect(await access.player()).toMatchObject({ name: "Guest-1", account: false });
  });
});

describe("tokens stay secret", () => {
  afterEach(() => vi.restoreAllMocks());
  it("logs nothing, whatever fails", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level));
    const { server, access } = setup();
    await access.gameToken();
    server.sessions.clear();
    await access.renewGameToken();
    await access.findRoom("NOPE22").catch(() => undefined);
    for (const log of logs) expect(log).not.toHaveBeenCalled();
    expect(server.calls.join()).not.toMatch(/token-|session-/);
  });
  it("takes them out of error reports", () => {
    expect(redactTokens("WebSocket wss://game.example/p/r?sessionId=abc&_authToken=ey.J.x failed")).toBe("WebSocket wss://game.example/p/r?sessionId=[removed]&_authToken=[removed] failed");
    expect(redactTokens('{"authorization":"Bearer ey.J.x"}')).toBe('{"authorization":"Bearer [removed]"}');
    expect(redactTokens("/play?room=ABC234")).toBe("/play?room=ABC234");
  });
});
