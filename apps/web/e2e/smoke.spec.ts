/**
 * Smoke tests (F0-T07, FTEST-02): every page loads, and /play handles names,
 * room codes and a server that refuses or can't be reached. They need no game server.
 */
import { expect, test, type Page } from "@playwright/test";

/** The website under test was built with a sign-in button, as for the tests with a game server. */
const CAN_SIGN_IN = process.env.E2E_FAKE_GITHUB === "1";

type Answer = { status?: number; headers?: Record<string, string>; body: object };

/** Stands in for the game server. `answers` is by path, and what isn't in there works. "unreachable": nothing answers. */
async function fakeServer(page: Page, answers: Record<string, Answer | ((body: unknown, query: URLSearchParams) => Answer)> | "unreachable" = {}): Promise<string[]> {
  const calls: string[] = [];
  const defaults: typeof answers = {
    "/api/auth/sign-in/anonymous": { headers: { "set-auth-token": "session" }, body: { user: { name: "Guest-123456" } } },
    "/api/auth/update-user": { body: { status: true } },
    "/api/game-token": () => ({ body: { token: `token-${calls.length}`, expiresAt: new Date(Date.now() + 300_000).toISOString() } }),
    "/api/stats": { body: { humans: 0, bots: 0, rooms: 0 } },
    "/api/leaderboard": (_body, query) => ({ body: { mode: query.get("mode"), period: query.get("period"), page: 1, limit: 20, total: 0, entries: [] } }),
    "/matchmake/": { status: 503, body: { code: 503, error: "Not in this test." } },
  };
  await page.route(/\/(api\/(auth|rooms|game-token|stats|leaderboard|users|matches)|matchmake)(\/|\?|$)/, async (route) => {
    const request = route.request();
    if (answers === "unreachable") return route.abort();
    const headers = {
      "access-control-allow-origin": request.headers().origin ?? "*",
      "access-control-allow-headers": "content-type, authorization",
      "access-control-allow-credentials": "true",
      "access-control-expose-headers": "set-auth-token, retry-after",
    };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const { pathname, searchParams } = new URL(request.url());
    calls.push(pathname);
    const all = { ...defaults, ...answers };
    const found = Object.entries(all).find(([path]) => pathname.startsWith(path))?.[1] ?? { status: 404, body: { error: "not_found", message: "Not in this test." } };
    const answer = typeof found === "function" ? found(request.postDataJSON(), searchParams) : found;
    return route.fulfill({ status: answer.status ?? 200, headers: { ...headers, ...answer.headers }, json: answer.body });
  });
  return calls;
}
const play = (page: Page) => page.getByRole("button", { name: "Play now" }).click();

test("the home page makes the visitor a guest, and leads to the game (F5-T03)", async ({ page }) => {
  const calls = await fakeServer(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Project Arena" })).toBeVisible();
  const signIns = () => calls.filter((path) => path === "/api/auth/sign-in/anonymous");
  await expect.poll(signIns).toHaveLength(1);
  await page.getByRole("link", { name: "Play", exact: true }).click();
  await expect(page).toHaveURL(/\/play$/);
  await expect(page.getByLabel("Your name")).toHaveValue("Guest-123456");
  expect(signIns()).toHaveLength(1);
});

test("/play draws its canvas in the browser only", async ({ page, request }) => {
  const html = await (await request.get("/play")).text();
  expect(html).not.toContain("<canvas");
  expect(html).toContain("Loading");
  await fakeServer(page);
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await page.goto("/play");
  await play(page);
  await expect(page.locator("canvas")).toBeVisible({ timeout: 15_000 });
  expect(errors).toEqual([]);
});

for (const [mode, brings, without] of [
  ["3D", "__THREE__", "__PIXI_"],
  ["Classic", "__PIXI_", "__THREE__"],
] as const) {
  test(`${mode} doesn't download what draws the other mode (F8 AC5)`, async ({ page }) => {
    const scripts: Array<Promise<string>> = [];
    page.on("response", (response) => {
      if (response.request().resourceType() === "script") scripts.push(response.text().catch(() => ""));
    });
    // Three.js and PixiJS announce themselves with these names.
    const downloaded = async (name: string) => (await Promise.all(scripts)).some((code) => code.includes(name));
    await fakeServer(page);
    await page.goto("/play");
    await page.getByRole("radio", { name: mode }).check();
    await play(page);
    await expect(page.locator("canvas")).toBeVisible({ timeout: 15_000 });
    expect(await downloaded(brings)).toBe(true);
    expect(await downloaded(without)).toBe(false);
  });
}

test("a browser that can't draw in 3D says so (F8)", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await fakeServer(page);
  await page.goto("/play");
  await play(page);
  await expect(page.getByRole("heading", { name: "Can’t draw in 3D" })).toBeVisible();
});

test("/play says so when the server can't be reached, and can try again", async ({ page }) => {
  await fakeServer(page, "unreachable");
  await page.goto("/play");
  await play(page);
  await expect(page.getByText("Couldn’t connect")).toBeVisible();
  await page.unrouteAll();
  await fakeServer(page);
  await play(page);
  await expect(page.getByRole("heading", { name: "The server is busy" })).toBeVisible();
  const retried = page.waitForRequest("**/matchmake/**");
  await page.getByRole("button", { name: "Try again" }).click();
  await retried;
});

test("an outdated page asks for a refresh and doesn't join (F1 AC4)", async ({ page }) => {
  await fakeServer(page, { "/matchmake/": { status: 426, body: { code: 426, error: "This game client is out of date." } } });
  await page.goto("/play");
  await play(page);
  await expect(page.getByRole("heading", { name: "A new version is available" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh" })).toBeVisible();
});

test("a refused name shows the reason, and another one can be tried (F5 AC2)", async ({ page }) => {
  const calls = await fakeServer(page, {
    "/api/auth/update-user": (body) =>
      (body as { name: string }).name === "Rude" ? { status: 400, body: { code: "INVALID_DISPLAY_NAME", message: "This name is not allowed." } } : { body: { status: true } },
  });
  await page.goto("/play");
  const name = page.getByLabel("Your name");
  await name.fill("No");
  await play(page);
  await expect(page.getByRole("alert").filter({ hasText: "at least 3 characters" })).toBeVisible();
  await name.fill("Rude");
  await play(page);
  await expect(page.getByRole("alert").filter({ hasText: "This name is not allowed." })).toBeVisible();
  expect(calls).not.toContain("/api/game-token");
  await name.fill("Nova");
  await play(page);
  await expect(page.locator("canvas")).toBeVisible({ timeout: 15_000 });
});

test("a guest name that arrives late doesn't get into what the player types", async ({ page }) => {
  await fakeServer(page);
  let answer = () => {};
  const asked = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/auth/sign-in/anonymous", async (route) => {
    await asked;
    await route.fallback();
  });
  await page.goto("/play");
  const name = page.getByLabel("Your name");
  await name.focus();
  const signedIn = page.waitForResponse("**/api/auth/sign-in/anonymous");
  answer();
  await signedIn;
  await page.waitForTimeout(200);
  await page.keyboard.type("Grace");
  await expect(name).toHaveValue("Grace");
  // Left empty, they keep the name they were given.
  await name.fill("");
  await name.blur();
  await expect(name).toHaveValue("Guest-123456");
});

test("a refused token is replaced once, and a ban shows the server's message (F5-T08)", async ({ page }) => {
  let joins = 0;
  const calls = await fakeServer(page, {
    "/matchmake/": () => (joins++ === 0 ? { status: 401, body: { code: 401, error: "Expired." } } : { status: 403, body: { code: 403, error: "This player is banned until 2027-01-01." } }),
  });
  await page.goto("/play");
  await play(page);
  await expect(page.getByRole("heading", { name: "You can’t play" })).toBeVisible();
  await expect(page.getByText("This player is banned until 2027-01-01.")).toBeVisible();
  expect(calls.filter((path) => path === "/api/game-token")).toHaveLength(2);
  expect(joins).toBe(2);
});

test("a room link that no longer works says why, and leads back to the lobby (F5-T08)", async ({ page }) => {
  await fakeServer(page, { "/api/rooms/ABC234": { status: 410, body: { error: "code_expired", message: "This room code has expired." } } });
  await page.goto("/play?room=abc234");
  await page.getByRole("button", { name: "Join room ABC234" }).click();
  await expect(page.getByRole("heading", { name: "This link has expired" })).toBeVisible();
  await page.getByRole("button", { name: "Back to the lobby" }).click();
  await expect(page).toHaveURL(/\/play$/);
  await expect(page.getByRole("button", { name: "Play now" })).toBeVisible();
});

test("a mistyped room code is noticed without asking the server", async ({ page }) => {
  const calls = await fakeServer(page);
  await page.goto("/play?room=O0");
  await expect(page.getByText("A room code has 6 letters and digits")).toBeVisible();
  await page.getByLabel("Have a room code?").fill("ABC10O");
  await page.getByRole("button", { name: "Join", exact: true }).click();
  await expect(page.getByText("A room code has 6 letters and digits")).toBeVisible();
  expect(calls.filter((path) => path.startsWith("/api/rooms"))).toEqual([]);
});

test("signing in isn't offered until a provider is set up (F5-T06)", async ({ page }) => {
  test.skip(CAN_SIGN_IN, "this website has one");
  await fakeServer(page);
  await page.goto("/play");
  await expect(page.getByRole("button", { name: "Play now" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Sign in/ })).toHaveCount(0);
});

test("the mode and the weapon are sent and remembered, and only Classic has the laser (F7 AC1, AC2, F9-T05)", async ({ page }) => {
  const joins: unknown[] = [];
  const urls: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/matchmake/")) urls.push(request.url().split("/").at(-1)!);
  });
  await fakeServer(page, {
    "/matchmake/": (body) => {
      const { mode, weapon } = body as { mode?: string; weapon?: string };
      joins.push([mode, weapon]);
      return { status: 503, body: { code: 503, error: "Not in this test." } };
    },
  });
  await page.goto("/play");
  const radio = (name: string) => page.getByRole("radio", { name });
  await expect(radio("3D")).toBeChecked();
  await expect(radio("Pistol")).toBeChecked();
  await expect(page.getByRole("radio")).toHaveCount(6);
  await expect(radio("Laser")).toHaveCount(0);
  await play(page);
  await expect.poll(() => joins).toEqual([["fps", "pistol"]]);

  await page.goto("/play");
  await radio("Classic").check();
  await expect(page.getByRole("radio")).toHaveCount(7);
  for (const text of ["Hits instantly, and you have a shield", "Short range", "Deadly up close", "Useless far away, slow to reload", "Very slow to fire, weak up close"]) {
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  }
  await radio("Laser").check();
  // 3D has no laser, so its first gun takes over.
  await radio("3D").check();
  await expect(radio("Pistol")).toBeChecked();
  await radio("Classic").check();
  await page.getByText("Sniper", { exact: true }).click();
  await play(page);
  await expect.poll(() => joins.at(-1)).toEqual(["ffa", "sniper"]);

  await page.goto("/play");
  await expect(radio("Classic")).toBeChecked();
  await expect(radio("Sniper")).toBeChecked();
  await radio("Sniper").press("ArrowUp");
  await expect(radio("Shotgun")).toBeChecked();
  await page.getByRole("button", { name: "Create a private room" }).click();
  await expect.poll(() => joins.length).toBe(3);
  expect(urls).toEqual(["arena-3d", "arena", "arena-private"]);
});

test("3D shows what a gun does by distance, and its host picks a map (F10-T07, F10-T08)", async ({ page }) => {
  const joins: unknown[] = [];
  await fakeServer(page, {
    "/matchmake/": (body) => {
      joins.push((body as { map?: string }).map);
      return { status: 503, body: { code: 503, error: "Not in this test." } };
    },
  });
  await page.goto("/play");
  await page.getByRole("radio", { name: "SMG" }).check();
  await expect(page.getByRole("table", { name: /^SMG: damage/ }).getByRole("rowheader")).toHaveText(["0–15 m", "15–30 m", "Over 30 m"]);
  await page.getByRole("radio", { name: "Sniper" }).check();
  await expect(page.getByRole("row", { name: "Any 180 90 77" })).toBeVisible();
  await expect(page.getByText("Hold the right mouse button")).toBeVisible();

  const create = page.getByRole("button", { name: "Create a private room" });
  await page.getByLabel("Map").selectOption("Citadel");
  await create.click();
  await expect.poll(() => joins).toEqual(["citadel-01"]);
  // Left to the server.
  await page.goto("/play");
  await create.click();
  await expect.poll(() => joins).toEqual(["citadel-01", undefined]);

  // Classic has one map, and guns that work differently.
  await page.goto("/play");
  await page.getByRole("radio", { name: "Classic" }).check();
  await expect(page.getByLabel("Map")).toHaveCount(0);
  await expect(page.getByRole("table")).toHaveCount(0);
});

test("an invitation shows the mode of the room, and its weapons (F9-T05)", async ({ page }) => {
  await fakeServer(page, { "/api/rooms/ABC234": { body: { roomId: "room-1", mode: "ffa" } } });
  await page.goto("/play?room=ABC234");
  await expect(page.getByText("This room plays Classic.")).toBeVisible();
  await expect(page.getByRole("radio", { name: "Laser" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "3D" })).toHaveCount(0);
});

test("the sound can be switched off, and stays off (F7-T05)", async ({ page }) => {
  await fakeServer(page);
  await page.goto("/play");
  await play(page);
  await page.getByRole("button", { name: "Sound on" }).click();
  await expect(page.getByRole("button", { name: "Sound off" })).toBeVisible();
  await page.goto("/play");
  await play(page);
  await expect(page.getByRole("button", { name: "Sound off" })).toBeVisible();
});

const MATCH_ID = "0190a000-0000-7000-8000-000000000000";
const matchId = (n: number) => `${MATCH_ID.slice(0, -2)}${String(n).padStart(2, "0")}`;
const participant = (id: string, name: string, placement: number, more: object = {}) => ({ id, name, bot: false, username: null, weapon: "laser", placement, score: 10, eliminations: 1, deaths: 1, damageDealt: 50, ratingBefore: null, ratingAfter: null, ...more });
const ADA = participant("0", "Ada", 1, { weapon: "sniper", username: "ada-123456", ratingBefore: 0, ratingAfter: 2.6 });
const storedMatch = (n: number, participants: object[] = [ADA, participant("1", "Guest", 2, { ratingBefore: 0, ratingAfter: -1.2 }), participant("2", "[BOT] Rex", 3, { bot: true })]) => ({
  matchId: matchId(n),
  mode: "ffa",
  mapId: "arena-01",
  endReason: "elimination",
  durationMs: 95_000,
  startedAt: "2026-12-29T10:00:00.000Z",
  endedAt: "2026-12-29T10:01:35.000Z",
  participants,
});
const profile = (stats: object = {}) => ({
  username: "ada-123456",
  name: "Ada",
  ratings: [{ mode: "ffa", rating: 2.6, matches: 1 }, { mode: "fps", rating: 7.4, matches: 2 }],
  stats: { matches: 3, wins: 1, eliminations: 4, deaths: 2, damageDealt: 1250, averagePlacement: 1.67, ...stats },
});
const board = (period: string, page: number, total: number, mode = "fps") => ({
  mode,
  period,
  page,
  limit: 20,
  total,
  entries: Array.from({ length: Math.min(20, total - 20 * (page - 1)) }, (_, i) => ({ rank: 20 * (page - 1) + i + 1, username: `p-${20 * (page - 1) + i + 1}`, name: `Player ${20 * (page - 1) + i + 1}`, score: period === "weekly" ? 1500 : 12.34 })),
});

test("the home page shows how many people are playing, and the top 10 (F6 AC4)", async ({ page }) => {
  await fakeServer(page, { "/api/stats": { body: { humans: 3, bots: 9, rooms: 2 } }, "/api/leaderboard": { body: { ...board("global", 1, 10), limit: 10 } } });
  await page.goto("/");
  await expect(page.getByText("3 players are in matches right now.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Top 10 in 3D" }).getByRole("rowheader")).toHaveCount(10);
  await expect(page.getByRole("link", { name: "Player 1", exact: true })).toHaveAttribute("href", "/u/p-1");
});

test("the leaderboard has pages and a weekly one, and tells a guest that they aren't on it (F6 AC2)", async ({ page }) => {
  await fakeServer(page, {
    "/api/leaderboard": (_body, query) => ({ body: board(query.get("period")!, Number(query.get("page")), query.get("mode") === "fps" ? 25 : 3, query.get("mode")!) }),
  });
  await page.goto("/leaderboard");
  await expect(page.getByText(CAN_SIGN_IN ? "Sign in to appear on the leaderboard." : "guests don’t appear on the leaderboard")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Rating" })).toBeVisible();
  await expect(page.getByRole("rowheader")).toHaveCount(20);
  await expect(page.getByRole("cell", { name: "12.3" }).first()).toBeVisible();
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
  await expect(page.getByRole("rowheader")).toHaveCount(5);
  await expect(page.getByRole("link", { name: "Next" })).toHaveCount(0);
  await page.getByRole("link", { name: "This week" }).click();
  await expect(page.getByText("Page 1 of 2")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Score" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "1,500" }).first()).toBeVisible();
  await page.getByRole("link", { name: "Classic" }).click();
  await expect(page.getByRole("rowheader")).toHaveCount(3);
  await expect(page).toHaveURL(/mode=ffa&period=weekly/);
});

test("a profile shows the stats, and older matches without gaps or repeats (F6 AC3)", async ({ page }) => {
  const asked: Array<string | null> = [];
  await fakeServer(page, {
    "/api/users/ada-123456/matches": (_body, query) => {
      asked.push(query.get("cursor"));
      const newer = query.get("cursor") === null;
      return { body: { matches: (newer ? [5, 4] : [3]).map((n) => ({ ...storedMatch(n), you: "0" })), nextCursor: newer ? matchId(4) : null } };
    },
    "/api/users/ada-123456": { body: profile() },
  });
  await page.goto("/u/ada-123456");
  await expect(page.getByRole("heading", { name: "Ada" })).toBeVisible();
  await expect(page.getByText("1,250")).toBeVisible();
  await expect(page.getByText("7.4", { exact: true })).toBeVisible();
  await expect(page.getByText("2.6", { exact: true })).toBeVisible();
  const links = page.getByRole("rowheader").getByRole("link");
  await expect(links).toHaveCount(2);
  await page.getByRole("button", { name: "Show older matches" }).click();
  await expect(links).toHaveCount(3);
  expect(await links.evaluateAll((all) => all.map((a) => a.getAttribute("href")))).toEqual([5, 4, 3].map((n) => `/match/${matchId(n)}`));
  await expect(page.getByRole("button", { name: "Show older matches" })).toHaveCount(0);
  expect(asked.at(-1)).toBe(matchId(4));
  await expect(page.getByRole("cell", { name: "+2.6" }).first()).toBeVisible();
});

test("a match summary labels bots, and calls guests Guest (F6 AC5)", async ({ page }) => {
  await fakeServer(page, { [`/api/matches/${matchId(1)}`]: { body: storedMatch(1) } });
  await page.goto(`/match/${matchId(1)}`);
  await expect(page.getByRole("rowheader")).toHaveText(["Ada", "Guest", "[BOT] Rex"]);
  await expect(page.getByRole("rowheader").getByRole("link")).toHaveText(["Ada"]);
  await expect(page.getByText("1:35 · Last one standing")).toBeVisible();
  await expect(page.getByRole("cell", { name: "Sniper" })).toHaveCount(1);
  await expect(page.getByRole("cell", { name: "Laser" })).toHaveCount(2);
  await expect(page.getByRole("cell", { name: "−1.2 (−1.2)" })).toBeVisible();
});

test("pages of nobody and nothing say so", async ({ page }) => {
  await fakeServer(page);
  await page.goto("/u/nobody");
  await expect(page.getByRole("heading", { name: "Player not found" })).toBeVisible();
  await page.goto(`/match/${MATCH_ID}`);
  await expect(page.getByText("There is no result for this match.")).toBeVisible();
});

test("a page that couldn't be loaded can try again", async ({ page }) => {
  await fakeServer(page, "unreachable");
  await page.goto("/leaderboard");
  await expect(page.getByText("This couldn’t be loaded.")).toBeVisible();
  await page.unrouteAll();
  await fakeServer(page);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Nobody is on this leaderboard yet.")).toBeVisible();
});

test("a sign-in that didn't work says so, and the guest stays", async ({ page }) => {
  await fakeServer(page);
  await page.goto("/play?room=ABC234&signin=failed&error=access_denied");
  await expect(page.getByText("Couldn’t sign you in")).toBeVisible();
  await expect(page.getByLabel("Your name")).toHaveValue("Guest-123456");
  await expect(page).toHaveURL(/\/play\?room=ABC234$/);
});

test("the web health endpoint responds", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.ok()).toBe(true);
  expect(await res.json()).toMatchObject({ status: "ok" });
});
