/**
 * Real matches in real browsers (F1 to F10), against a game server on
 * NEXT_PUBLIC_GAME_SERVER_URL. Runs with E2E_GAME_SERVER=1. They run one after
 * the other, because every page draws the arena.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";

test.describe.configure({ mode: "default" });
test.skip(process.env.E2E_GAME_SERVER !== "1", "needs a game server");
test.setTimeout(120_000);

/** WebSocket messages of each page, counted outside of it. */
const framesOf = new WeakMap<Page, { sent: number; received: number }>();

type WeaponName = "Laser" | "Pistol" | "SMG" | "Shotgun" | "Sniper";

/** A new visitor on the page before a match, of Classic unless they are invited to a room. */
async function visit(browser: Browser, query = "", weapon: WeaponName = "Laser"): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  const frames = { sent: 0, received: 0 };
  framesOf.set(page, frames);
  page.on("websocket", (socket) => {
    socket.on("framesent", () => frames.sent++);
    socket.on("framereceived", () => frames.received++);
  });
  await page.goto(`/play?debug=1${query}`);
  if (!query.includes("room=")) await page.getByRole("radio", { name: "Classic" }).check();
  await page.getByRole("radio", { name: weapon }).check();
  return page;
}
const connected = (page: Page) => expect(page.locator("main")).toHaveAttribute("data-status", "connected", { timeout: 15_000 });

/** Creates a private room, and returns its code. */
async function host(page: Page, bots = false): Promise<string> {
  await page.getByLabel("Fill the room with bots").setChecked(bots);
  await page.getByRole("button", { name: "Create a private room" }).click();
  await connected(page);
  return page.getByTestId("room-code").innerText();
}
async function joinInvitation(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Join room/ }).click();
  await connected(page);
}
/** Leaves as a player does, by going to another page, and frees the slot at once. */
async function leave(page: Page): Promise<void> {
  await page.goto("/");
  await page.context().close();
}
const inPhase = (page: Page, phase: string, timeout = 25_000) => expect(page.locator("main")).toHaveAttribute("data-phase", phase, { timeout });

async function position(page: Page, who: "self" | "other"): Promise<{ x: number; y: number }> {
  const [x, y] = (await page.getByTestId(`position-${who}`).first().innerText()).split(",").map(Number);
  return { x: x!, y: y! };
}
const number = async (page: Page, id: string) => Number.parseFloat(await page.getByTestId(`debug-${id}`).innerText());

/** Starts a match between two pages, without bots: they have a private room. */
async function startMatch(browser: Browser, queryA = "", queryB = "", weaponA?: WeaponName, weaponB?: WeaponName): Promise<[Page, Page]> {
  const a = await visit(browser, queryA, weaponA);
  const b = await visit(browser, `${queryB}&room=${await host(a)}`, weaponB);
  await joinInvitation(b);
  await inPhase(a, "countdown");
  await expect(a.getByText("Get ready")).toBeVisible();
  await Promise.all([inPhase(a, "playing"), inPhase(b, "playing")]);
  return [a, b];
}

/** Holds the key that leads away from the nearer wall. Returns how far the player went and how long the key was held, at most. */
async function walk(page: Page, ms: number): Promise<{ distance: number; heldMs: number }> {
  const from = await position(page, "self");
  const key = from.x < 800 ? "KeyD" : "KeyA";
  const start = performance.now();
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  await page.keyboard.up(key);
  const heldMs = performance.now() - start;
  await page.waitForTimeout(500);
  return { distance: Math.abs((await position(page, "self")).x - from.x), heldMs };
}

/** Walks to the middle of the arena, where the zone's first shrinks (after 30 s and 60 s) don't hurt a player who then stands still. */
async function walkToCentre(page: Page): Promise<void> {
  const held = new Set<string>();
  const hold = async (key: string, on: boolean) => {
    if (on === held.has(key)) return;
    if (on) held.add(key);
    else held.delete(key);
    await (on ? page.keyboard.down(key) : page.keyboard.up(key));
  };
  await expect(async () => {
    const { x, y } = await position(page, "self");
    const far = Math.hypot(x - 800, y - 450) > 300;
    await hold("KeyD", far && x < 780);
    await hold("KeyA", far && x > 820);
    await hold("KeyS", far && y < 430);
    await hold("KeyW", far && y > 470);
    expect(far).toBe(false);
  }).toPass({ timeout: 10_000, intervals: [30] });
  await page.waitForTimeout(500);
}

test("the server refuses a page with another protocol version, which then asks for a refresh (F1 AC4)", async ({ page }) => {
  await page.route("**/matchmake/**", (route) => {
    const options = route.request().postDataJSON() as { protocolVersion: number } | null;
    return options ? route.continue({ postData: JSON.stringify({ ...options, protocolVersion: options.protocolVersion - 1 }) }) : route.continue();
  });
  await page.goto("/play");
  await page.getByRole("button", { name: "Play now" }).click();
  await expect(page.getByRole("heading", { name: "A new version is available" })).toBeVisible();
});

test("two browsers play a round, from the lobby to the results", async ({ browser }) => {
  const [a, b] = await startMatch(browser);
  await expect(a.getByLabel("Time left")).toHaveText(/^[23]:\d\d$/);
  await expect(a.getByRole("meter", { name: "Health" })).toHaveAttribute("aria-valuenow", "100");

  // 300 units per second, and the other browser sees the same.
  const { distance, heldMs } = await walk(a, 1000);
  expect(distance).toBeGreaterThan(200);
  expect(distance).toBeLessThan(0.3 * heldMs + 60); // 2 ticks and a frame of tolerance
  const self = await position(a, "self");
  const seen = await position(b, "other");
  expect(Math.hypot(self.x - seen.x, self.y - seen.y)).toBeLessThan(1);

  // Standing still, it sends 30 inputs, a ping and a pong per second, and gets 20 states and the same two back.
  // A busy machine hiccups now and then, so one good stretch of 5 s is enough. A wrong rate never has one.
  const frames = framesOf.get(a)!;
  await expect(async () => {
    const before = { ...frames, at: performance.now() };
    await a.waitForTimeout(5000);
    const seconds = (performance.now() - before.at) / 1000;
    expect(Math.abs((frames.sent - before.sent) / seconds - 32)).toBeLessThan(2);
    expect(Math.abs((frames.received - before.received) / seconds - 22)).toBeLessThan(2);
  }).toPass({ timeout: 21_000, intervals: [0] });

  // Dash: the cooldown starts at once.
  await a.keyboard.press("Space");
  await expect(a.locator("[data-ready=false]", { hasText: "Dash" })).toBeVisible();
  await a.keyboard.press("Shift");
  await expect(a.locator("[data-active=true]", { hasText: "Shield" })).toBeVisible();

  // Leaving is an elimination, so the one who stays wins, sees the results, and the room closes.
  await leave(b);
  await expect(a.getByRole("heading", { name: "You won!" })).toBeVisible();
  await expect(a.getByText(/The room closes in \d+ s/)).toBeVisible();
  await expect(a.locator("main")).toHaveAttribute("data-status", "finished", { timeout: 15_000 });
  await expect(a.getByRole("heading", { name: "You won!" })).toBeVisible();
  // The code was for this match only.
  await a.getByRole("button", { name: "Back to the lobby" }).click();
  await expect(a.getByRole("button", { name: "Play now" })).toBeVisible();
  await leave(a);
});

/** Walks A towards the other player until in range, aiming at them all the time with the trigger held, until the match is over. */
async function shootOut(a: Page, range: number): Promise<void> {
  const box = (await a.locator("canvas").boundingBox())!;
  const scale = Math.min(box.width / 1600, box.height / 900);
  const left = (box.width - 1600 * scale) / 2;
  const top = (box.height - 900 * scale) / 2;
  const held = new Set<string>();
  const hold = async (key: string, on: boolean) => {
    if (on === held.has(key)) return;
    if (on) held.add(key);
    else held.delete(key);
    await (on ? a.keyboard.down(key) : a.keyboard.up(key));
  };
  await a.mouse.move(box.width / 2, box.height / 2);
  await a.mouse.down();
  await expect(async () => {
    const [me, foe] = [await position(a, "self"), await position(a, "other")];
    await a.mouse.move(left + foe.x * scale, top + foe.y * scale);
    const far = Math.hypot(foe.x - me.x, foe.y - me.y) > range;
    await hold("KeyD", far && foe.x - me.x > 20);
    await hold("KeyA", far && me.x - foe.x > 20);
    await hold("KeyS", far && foe.y - me.y > 20);
    await hold("KeyW", far && me.y - foe.y > 20);
    await expect(a.locator("main")).toHaveAttribute("data-phase", "ended", { timeout: 1 });
  }).toPass({ timeout: 40_000, intervals: [30] });
  await a.mouse.up();
}

test("one player shoots the other out of the match", async ({ browser }) => {
  const [a, b] = await startMatch(browser);
  await shootOut(a, 200);
  await expect(a.getByRole("heading", { name: "You won!" })).toBeVisible();
  await expect(b.getByRole("heading", { name: "You placed 2 of 2" })).toBeVisible();
  // 1 elimination: 100 points, 100 more for the last one standing, and a point per second.
  await expect(a.getByRole("row", { name: /^1 You Laser 1 100 2\d\d$/ })).toBeVisible();
  expect(await number(a, "rewind")).toBeGreaterThan(60);
  await leave(a);
  await leave(b);
});

const POOR = "&rtt=150&jitter=30&stall=2";
for (const [weapon, other, range] of [["Pistol", "SMG", 250], ["SMG", "Shotgun", 150], ["Shotgun", "Sniper", 100], ["Sniper", "Pistol", 350]] as const) {
  test(`${weapon}: fires, reloads, survives a reconnect and wins on a poor connection (F7 AC1, AC4 to AC6)`, async ({ browser }) => {
    const [a, b] = await startMatch(browser, POOR, POOR, weapon, other);
    const ammo = a.getByTestId("ammo");
    await expect(ammo).toContainText(weapon);
    await expect(b.getByTestId("ammo")).toContainText(other);
    const left = async () => Number(/(\d+) \/ \d+/.exec(await ammo.innerText())?.[1]);
    const full = await left();
    await expect(a.getByText("Dash")).toBeVisible();
    await expect(a.getByText("Shield")).toHaveCount(0);

    // One shot, away from the other player.
    const box = (await a.locator("canvas").boundingBox())!;
    const [me, foe] = [await position(a, "self"), await position(a, "other")];
    await a.mouse.move(foe.x > me.x ? 5 : box.width - 5, box.height / 2);
    await a.mouse.click(foe.x > me.x ? 5 : box.width - 5, box.height / 2);
    await expect.poll(left).toBe(full - 1);
    // The server agrees: it is still so when its answer is long there, and after a reconnection.
    await a.waitForTimeout(1000);
    expect(await left()).toBe(full - 1);
    await a.context().setOffline(true);
    await expect(a.getByRole("heading", { name: "Connection lost" })).toBeVisible({ timeout: 10_000 });
    await a.context().setOffline(false);
    await connected(a);
    await expect(ammo).toContainText(weapon);
    await expect.poll(left).toBe(full - 1);

    await a.keyboard.press("KeyR");
    await expect(ammo).toContainText("Reloading");
    await expect.poll(left, { timeout: 6000 }).toBe(full);

    await shootOut(a, range);
    await expect(a.getByRole("heading", { name: "You won!" })).toBeVisible();
    await expect(a.getByRole("row", { name: new RegExp(`^1 You ${weapon} 1 `) })).toBeVisible();
    await expect(b.getByRole("row", { name: new RegExp(`^2 You ${other} 0 `) })).toBeVisible();
    await leave(a);
    await leave(b);
  });
}

test("on a slow connection, movement is immediate and agrees with the server (F2, F3)", async ({ browser }) => {
  const [a, b] = await startMatch(browser, "&rtt=500&jitter=30&stall=2", POOR);
  await a.waitForTimeout(3000);
  expect(await number(a, "rtt")).toBeGreaterThan(400);
  expect(await number(b, "rtt")).toBeGreaterThan(120);

  // The server's answer takes 500 ms. The prediction must not wait for it, however slowly this machine draws.
  const from = await position(a, "self");
  const key = from.x < 800 ? "KeyD" : "KeyA";
  const delay = await a.evaluate(async (code) => {
    const shown = () => document.querySelector('[data-testid="position-self"]')!.textContent;
    const before = shown();
    const start = performance.now();
    window.dispatchEvent(new KeyboardEvent("keydown", { code }));
    while (shown() === before) await new Promise(requestAnimationFrame);
    return performance.now() - start;
  }, key);
  expect(delay).toBeLessThan(400);
  await a.waitForTimeout(1000);
  await a.evaluate((code) => window.dispatchEvent(new KeyboardEvent("keyup", { code })), key);
  await a.waitForTimeout(2500);
  const self = await position(a, "self");
  const seen = await position(b, "other");
  expect(Math.hypot(self.x - seen.x, self.y - seen.y)).toBeLessThan(1);
  await leave(a);
  await leave(b);
});

test("a network that stalls for 1.5 s and then delivers everything at once doesn't get the player kicked", async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  let held: Array<() => void> | undefined;
  await a.routeWebSocket(/.*/, (socket) => {
    const server = socket.connectToServer();
    const pass = (deliver: () => void) => void (held ? held.push(deliver) : deliver());
    socket.onMessage((message) => pass(() => server.send(message)));
    server.onMessage((message) => pass(() => socket.send(message)));
  });
  await a.goto("/play?debug=1");
  await a.getByRole("radio", { name: "Classic" }).check();
  const b = await visit(browser, `&room=${await host(a)}`);
  await joinInvitation(b);
  await Promise.all([inPhase(a, "playing"), inPhase(b, "playing")]);
  for (let i = 0; i < 2; i++) {
    held = [];
    await a.waitForTimeout(1500);
    const late = held;
    held = undefined;
    for (const deliver of late) deliver();
    await a.waitForTimeout(1500);
  }
  await expect(a.locator("main")).toHaveAttribute("data-status", "connected");
  await inPhase(a, "playing");
  expect((await walk(a, 500)).distance).toBeGreaterThan(100);
  await leave(a);
  await leave(b);
});

test("a player who loses the network for 10 s returns to the same match (F4 AC4)", async ({ browser }) => {
  const [a, b] = await startMatch(browser);
  // Both outlive the zone's first shrink, so that B wins because A's slot is gone.
  await Promise.all([walkToCentre(a), walkToCentre(b)]);
  const before = await position(a, "self");
  await a.context().setOffline(true);
  await expect(a.getByRole("heading", { name: "Connection lost" })).toBeVisible();
  await expect(a.getByText(/Your place is held for 1\d s/)).toBeVisible();
  await a.waitForTimeout(10_000);
  await a.context().setOffline(false);
  await expect(a.locator("main")).toHaveAttribute("data-status", "connected", { timeout: 6000 });
  await inPhase(a, "playing");
  expect(await position(a, "self")).toEqual(before);
  expect((await walk(a, 500)).distance).toBeGreaterThan(100);

  // More than 20 s: the slot is gone.
  await a.context().setOffline(true);
  await expect(a.getByRole("heading", { name: "You lost your place" })).toBeVisible({ timeout: 25_000 });
  await expect(b.getByRole("heading", { name: "You won!" })).toBeVisible({ timeout: 10_000 });
  await a.context().close();
  await leave(b);
});

test("a lone guest is in a match with labelled bots within 15 s, and sees them in the results (F5 AC1)", async ({ page }) => {
  test.setTimeout(260_000);
  await page.goto("/");
  const start = performance.now();
  await page.getByRole("link", { name: "Play", exact: true }).click();
  await page.getByRole("button", { name: "Play now" }).click();
  await inPhase(page, "playing", 15_000);
  const seconds = (performance.now() - start) / 1000;
  console.log(`Playing after ${seconds.toFixed(1)} s`);
  expect(seconds).toBeLessThan(15);

  const names = () => page.getByRole("rowheader").allInnerTexts();
  await expect.poll(async () => (await names()).filter((name) => /^\[BOT\] [^[]+$/.test(name)).length).toBe(5);
  expect(await names()).toContain("You");

  // Until the zone or the bots have decided it: 3 minutes at most.
  await inPhase(page, "ended", 200_000);
  await expect(page.getByRole("columnheader", { name: "Damage" })).toBeVisible();
  expect((await names()).filter((name) => name.startsWith("[BOT] "))).toHaveLength(5);

  // The public arena always has another match.
  await page.getByRole("button", { name: "Play again" }).click();
  await inPhase(page, "waiting");
  await leave(page);
});

test("a friend gets into a private room through its link, with the names they chose (F5 AC4)", async ({ browser }) => {
  const a = await visit(browser);
  await a.getByLabel("Your name").fill("Ada");
  await host(a);
  await expect(a.getByText("Waiting for a player")).toBeVisible();
  await expect(a.getByText("The match starts once a second player has joined.")).toBeVisible();
  const link = await a.getByLabel("Link to this room").inputValue();

  const b = await (await browser.newContext()).newPage();
  await b.goto(link);
  await b.getByLabel("Your name").fill("Grace");
  await joinInvitation(b);
  await Promise.all([inPhase(a, "playing"), inPhase(b, "playing")]);
  // No bots, as the host decided.
  await expect(a.getByRole("rowheader")).toHaveCount(2);
  await expect(a.getByRole("rowheader", { name: "Grace" })).toBeVisible();
  await expect(b.getByRole("rowheader", { name: "Ada" })).toBeVisible();

  // This guest has a name by now, so the link leads straight to the room. But its match is running.
  await b.goto(link);
  await expect(b.getByRole("heading", { name: "The match has started" })).toBeVisible();
  await leave(a);
  await leave(b);
});

test("the host can fill a private room with bots", async ({ browser }) => {
  const a = await visit(browser);
  await host(a, true);
  await expect(a.getByText(/Bots fill the arena in \d+ s/)).toBeVisible();
  await inPhase(a, "playing");
  await expect(a.getByRole("rowheader", { name: /^\[BOT\] / })).toHaveCount(5);
  await leave(a);
});

/**
 * GitHub's own page, where the player would agree. It sends them back with a code, which
 * the game server's stand-in for GitHub (e2e/fake-github.mjs in the backend) takes for their login.
 */
async function gitHubKnows(page: Page, login: string): Promise<void> {
  await page.context().route("https://github.com/**", (route) => {
    const asked = new URL(route.request().url()).searchParams;
    const back = new URL(asked.get("redirect_uri")!);
    back.search = String(new URLSearchParams({ code: login, state: asked.get("state")! }));
    return route.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(back.href)})</script>` });
  });
}

test("a guest who signs in keeps their match and rating, also after a refresh and a new login (F6 AC1)", async ({ browser }) => {
  test.skip(process.env.E2E_FAKE_GITHUB !== "1", "needs a game server with a stand-in for GitHub");
  const [a, b] = await startMatch(browser);
  await leave(b);
  await expect(a.getByRole("heading", { name: "You won!" })).toBeVisible();

  // Nobody is an account yet.
  await a.getByRole("link", { name: "Match summary" }).click();
  await expect(async () => {
    if (await a.getByRole("button", { name: "Look again" }).isVisible()) await a.getByRole("button", { name: "Look again" }).click();
    await expect(a.getByRole("rowheader")).toHaveText(["Guest", "Guest"], { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await expect(a.getByRole("cell", { name: "Laser" })).toHaveCount(2);
  const summary = new URL(a.url()).pathname;

  const login = `e2e-${Date.now().toString(36).slice(-8)}`;
  await gitHubKnows(a, login);
  await a.getByRole("link", { name: "Leaderboard" }).click();
  await expect(a.getByText("Sign in to appear on the leaderboard.")).toBeVisible();
  await a.getByRole("button", { name: "Sign in with GitHub" }).click();
  await expect(a.getByRole("link", { name: "Your profile" })).toBeVisible();
  await expect(a).toHaveURL(/\/leaderboard$/);
  await expect(a.getByText("Sign in to appear on the leaderboard.")).toHaveCount(0);

  const profile = async (page: Page) => {
    await page.getByRole("link", { name: "Your profile" }).click();
    await expect(page.getByRole("heading", { name: login })).toBeVisible();
    await expect(page.getByRole("rowheader").getByRole("link")).toHaveCount(1);
    await expect(page.getByRole("rowheader").getByRole("link")).toHaveAttribute("href", summary);
    return page.locator(".facts").innerText();
  };
  const facts = await profile(a);
  expect(facts).toMatch(/Rating, Classic\s+\d+\.\d/);
  expect(facts).toMatch(/Wins\s+1/);
  await a.reload();
  await expect(a.locator(".facts")).toBeVisible();
  expect(await a.locator(".facts").innerText()).toBe(facts);

  // The leaderboards have them, by name.
  for (const period of ["global", "weekly"]) {
    await a.goto(`/leaderboard?mode=ffa&period=${period}`);
    await expect(a.getByRole("rowheader", { name: `${login} (you)` })).toBeVisible();
  }

  // Somewhere else, as a new guest, the same login leads to the same player.
  const c = await (await browser.newContext()).newPage();
  await gitHubKnows(c, login);
  await c.goto("/play");
  await c.getByRole("button", { name: "Sign in with GitHub" }).click();
  await expect(c.getByLabel("Your name")).toHaveValue(login);
  expect(await profile(c)).toBe(facts);

  // And an account can play.
  await c.goto("/play");
  await host(c);
  await leave(c);
  await a.context().close();
});

test("the website forwards /api to the game server, except what it has itself (F5-T06)", async ({ request }) => {
  expect(await (await request.get("/api/health")).json()).toMatchObject({ status: "ok" });
  const response = await request.post("/api/game-token");
  expect(response.status()).toBe(401);
  expect(await response.json()).toMatchObject({ error: "unauthorized" });
});

test("3D: two browsers move, jump, fire, reload and see each other on a poor connection (F8, F9)", async ({ browser }) => {
  const open = async (query: string) => {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`/play?debug=1${query}`);
    return page;
  };
  const a = await open(POOR);
  await a.getByRole("radio", { name: "3D" }).check();
  await a.getByRole("radio", { name: "SMG" }).check();
  // Without the simulator, which would still be holding the message that B leaves when the page is gone.
  const b = await open(`&room=${await host(a)}`);
  await expect(b.getByText("This room plays 3D.")).toBeVisible();
  await expect(b.getByRole("radio", { name: "Laser" })).toHaveCount(0);
  await joinInvitation(b);
  await a.getByRole("button", { name: "Take control" }).click();
  await expect(a.locator("main")).toHaveAttribute("data-locked", "true");
  await Promise.all([inPhase(a, "playing"), inPhase(b, "playing")]);

  const place = async (page: Page, who: "self" | "other") => (await page.getByTestId(`position-${who}`).innerText()).split(",").map(Number) as [number, number, number];
  const apart = (p: readonly number[], q: readonly number[]) => Math.hypot(...p.map((n, i) => n - q[i]!));
  // Some ways from the start may be blocked by a wall, but not all.
  let furthest = 0;
  for (const key of ["KeyW", "KeyD", "KeyS", "KeyA"]) {
    const from = await place(a, "self");
    await a.keyboard.down(key);
    await a.waitForTimeout(700);
    await a.keyboard.up(key);
    await a.waitForTimeout(300);
    furthest = Math.max(furthest, apart(from, await place(a, "self")));
    if (furthest > 100) break;
  }
  expect(furthest).toBeGreaterThan(100);
  await a.keyboard.press("Space");
  await expect.poll(async () => (await place(a, "self"))[1], { intervals: [30] }).toBeGreaterThan(10);
  await expect.poll(async () => apart(await place(a, "self"), await place(b, "other")), { timeout: 5000 }).toBeLessThan(1);

  const left = async () => Number(/(\d+) \/ \d+/.exec(await a.getByTestId("ammo").innerText())?.[1]);
  const full = await left();
  await a.mouse.down();
  await expect.poll(left).toBeLessThan(full);
  await a.mouse.up();
  const rest = await left();
  await a.waitForTimeout(1000);
  // The server has counted the same shots. One more may have left between the look and the release.
  expect(rest - (await left())).toBeLessThanOrEqual(1);
  await a.keyboard.press("KeyR");
  await expect.poll(left, { timeout: 6000 }).toBe(full);

  await leave(b);
  await expect(a.getByRole("heading", { name: "You won!" })).toBeVisible();
  // The results need the mouse.
  await expect(a.locator("main")).toHaveAttribute("data-locked", "false");
  await leave(a);
});

test("3D: a lone guest finishes a match on Citadel with bots, and finds the map in the summary (F10)", async ({ page }) => {
  test.setTimeout(280_000);
  await page.goto("/play?debug=1");
  await page.getByRole("radio", { name: "3D" }).check();
  await page.getByRole("radio", { name: "Sniper" }).check();
  await page.getByLabel("Map").selectOption("Citadel");
  await host(page, true);
  await expect(page.getByText("Map: Citadel")).toBeVisible();
  await page.getByRole("button", { name: "Take control" }).click();
  await expect(page.locator("main")).toHaveAttribute("data-locked", "true");
  await inPhase(page, "playing");
  await expect(page.getByTestId("area")).not.toBeEmpty();

  // Its lines, since the box around them has no size.
  await expect(page.getByTestId("crosshair").locator("i").first()).toBeVisible();
  await page.mouse.down({ button: "right" });
  await expect(page.getByTestId("scope")).toBeVisible();
  await expect(page.getByTestId("crosshair")).toHaveCount(0);
  const ammo = page.getByTestId("ammo");
  const full = await ammo.innerText();
  await page.mouse.click(640, 360);
  await expect(ammo).not.toHaveText(full);
  await page.mouse.up({ button: "right" });
  await expect(page.getByTestId("scope")).toHaveCount(0);

  await inPhase(page, "ended", 200_000);
  await expect(page.getByRole("rowheader", { name: /^\[BOT\] / })).toHaveCount(5);
  await page.getByRole("link", { name: "Match summary" }).click();
  await expect(async () => {
    if (await page.getByRole("button", { name: "Look again" }).isVisible()) await page.getByRole("button", { name: "Look again" }).click();
    await expect(page.getByText(/^3D · Citadel · /)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
});

test("the menu opens during a match, and leads back to it or out of it", async ({ page }) => {
  await page.goto("/play");
  await page.getByRole("radio", { name: "Classic" }).check();
  await page.getByRole("button", { name: "Create a private room" }).click();
  await inPhase(page, "waiting");
  const menu = page.getByRole("region", { name: "Menu" });
  await expect(menu).toHaveCount(0);
  await page.keyboard.press("Escape");
  await menu.getByRole("button", { name: "Back to the match" }).click();
  await expect(menu).toHaveCount(0);
  await page.getByRole("button", { name: "Menu" }).click();
  await menu.getByRole("button", { name: "Leave the match" }).click();
  await expect(page.getByRole("button", { name: "Play now" })).toBeVisible();

  // In 3D it is there whenever the mouse is free.
  await page.getByRole("radio", { name: "3D" }).check();
  await page.getByRole("button", { name: "Create a private room" }).click();
  await inPhase(page, "waiting");
  await menu.getByRole("button", { name: "Leave the match" }).click();
  await expect(page.getByRole("button", { name: "Play now" })).toBeVisible();
});
