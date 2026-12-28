/**
 * Smoke tests (F0-T07, FTEST-02): every page loads, and /play handles names,
 * room codes and a server that refuses or can't be reached. They need no game server.
 */
import { expect, test, type Page } from "@playwright/test";

type Answer = { status?: number; headers?: Record<string, string>; body: object };

/** Stands in for the game server. `answers` is by path, and what isn't in there works. "unreachable": nothing answers. */
async function fakeServer(page: Page, answers: Record<string, Answer | ((body: unknown) => Answer)> | "unreachable" = {}): Promise<string[]> {
  const calls: string[] = [];
  const defaults: typeof answers = {
    "/api/auth/sign-in/anonymous": { headers: { "set-auth-token": "session" }, body: { user: { name: "Guest-123456" } } },
    "/api/auth/update-user": { body: { status: true } },
    "/api/game-token": () => ({ body: { token: `token-${calls.length}`, expiresAt: new Date(Date.now() + 300_000).toISOString() } }),
    "/matchmake/": { status: 503, body: { code: 503, error: "Not in this test." } },
  };
  await page.route(/\/(api\/(auth|rooms|game-token)|matchmake)(\/|$)/, async (route) => {
    const request = route.request();
    if (answers === "unreachable") return route.abort();
    const headers = {
      "access-control-allow-origin": request.headers().origin ?? "*",
      "access-control-allow-headers": "content-type, authorization",
      "access-control-allow-credentials": "true",
      "access-control-expose-headers": "set-auth-token, retry-after",
    };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const { pathname } = new URL(request.url());
    calls.push(pathname);
    const all = { ...defaults, ...answers };
    const found = Object.entries(all).find(([path]) => pathname.startsWith(path))?.[1] ?? { status: 404, body: {} };
    const answer = typeof found === "function" ? found(request.postDataJSON()) : found;
    return route.fulfill({ status: answer.status ?? 200, headers: { ...headers, ...answer.headers }, json: answer.body });
  });
  return calls;
}
const play = (page: Page) => page.getByRole("button", { name: "Play now" }).click();

test("the home page makes the visitor a guest, and leads to the game (F5-T03)", async ({ page }) => {
  const calls = await fakeServer(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Project Arena" })).toBeVisible();
  await expect.poll(() => calls).toEqual(["/api/auth/sign-in/anonymous"]);
  await page.getByRole("link", { name: "Play" }).click();
  await expect(page).toHaveURL(/\/play$/);
  await expect(page.getByLabel("Your name")).toHaveValue("Guest-123456");
  expect(calls).toHaveLength(1);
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
  await expect(page.locator("canvas")).toBeVisible({ timeout: 5000 });
  expect(errors).toEqual([]);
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
  await expect(page.locator("canvas")).toBeVisible();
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
  await fakeServer(page);
  await page.goto("/play");
  await expect(page.getByRole("button", { name: "Play now" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Sign in/ })).toHaveCount(0);
});

for (const [path, heading] of [
  ["/leaderboard", "Leaderboard"],
  ["/u/someone", "Player profile"],
  ["/match/0190a000-0000-7000-8000-000000000000", "Match summary"],
] as const) {
  test(`${path} renders`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  });
}

test("the web health endpoint responds", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.ok()).toBe(true);
  expect(await res.json()).toMatchObject({ status: "ok" });
});
