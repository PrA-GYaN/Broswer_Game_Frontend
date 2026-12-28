/**
 * A real match between two browsers (F1 to F4), against a game server on
 * NEXT_PUBLIC_GAME_SERVER_URL. Runs with E2E_GAME_SERVER=1. The tests share the server's
 * public rooms, so they run one after the other, in this file only.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";

test.describe.configure({ mode: "serial" });
test.skip(process.env.E2E_GAME_SERVER !== "1", "needs a game server");
test.setTimeout(120_000);

/** WebSocket messages of each page, counted outside of it. */
const framesOf = new WeakMap<Page, { sent: number; received: number }>();

async function open(browser: Browser, params = ""): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  const frames = { sent: 0, received: 0 };
  framesOf.set(page, frames);
  page.on("websocket", (socket) => {
    socket.on("framesent", () => frames.sent++);
    socket.on("framereceived", () => frames.received++);
  });
  await page.goto(`/play?debug=1${params}`);
  await expect(page.locator("main")).toHaveAttribute("data-status", "connected", { timeout: 15_000 });
  return page;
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

/** Starts a match between two pages. */
async function startMatch(browser: Browser): Promise<[Page, Page]> {
  const a = await open(browser);
  const b = await open(browser);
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
  const frames = framesOf.get(a)!;
  const before = { ...frames, at: performance.now() };
  await a.waitForTimeout(5000);
  const seconds = (performance.now() - before.at) / 1000;
  expect(Math.abs((frames.sent - before.sent) / seconds - 32)).toBeLessThan(2);
  expect(Math.abs((frames.received - before.received) / seconds - 22)).toBeLessThan(2);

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
  await a.getByRole("button", { name: "Play again" }).click();
  await inPhase(a, "waiting");
  await leave(a);
});

test("one player shoots the other out of the match", async ({ browser }) => {
  const [a, b] = await startMatch(browser);
  // Walk A towards B until in range, aiming at them all the time, and hold fire.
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
    const far = Math.hypot(foe.x - me.x, foe.y - me.y) > 200;
    await hold("KeyD", far && foe.x - me.x > 20);
    await hold("KeyA", far && me.x - foe.x > 20);
    await hold("KeyS", far && foe.y - me.y > 20);
    await hold("KeyW", far && me.y - foe.y > 20);
    await expect(a.locator("main")).toHaveAttribute("data-phase", "ended", { timeout: 1 });
  }).toPass({ timeout: 30_000, intervals: [30] });
  await a.mouse.up();
  await expect(a.getByRole("heading", { name: "You won!" })).toBeVisible();
  await expect(b.getByRole("heading", { name: "You placed 2 of 2" })).toBeVisible();
  // 1 elimination: 100 points, 100 more for the last one standing, and a point per second.
  await expect(a.getByRole("row", { name: /^1 You 1 2\d\d$/ })).toBeVisible();
  expect(await number(a, "rewind")).toBeGreaterThan(60);
  await leave(a);
  await leave(b);
});

test("on a slow connection, movement is immediate and agrees with the server (F2, F3)", async ({ browser }) => {
  const a = await open(browser, "&rtt=500&jitter=30&stall=2");
  const b = await open(browser, "&rtt=150&jitter=30&stall=2");
  await Promise.all([inPhase(a, "playing"), inPhase(b, "playing")]);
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
  const b = await open(browser);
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
