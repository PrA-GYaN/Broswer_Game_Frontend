/**
 * Smoke tests (F0-T07, FTEST-02): every page loads, and /play handles a server that
 * can't be reached or speaks another protocol version. They need no game server.
 */
import { expect, test, type Page } from "@playwright/test";

/** Answers every request to join a room. */
async function refuseJoins(page: Page, respond: { status: number; body: object } | "unreachable"): Promise<void> {
  await page.route("**/matchmake/**", (route) => {
    if (respond === "unreachable") return route.abort();
    const origin = route.request().headers().origin ?? "*";
    const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "content-type", "access-control-allow-credentials": "true" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    return route.fulfill({ status: respond.status, headers, json: respond.body });
  });
}

test("the home page leads to the game", async ({ page }) => {
  await refuseJoins(page, "unreachable");
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Project Arena" })).toBeVisible();
  await page.getByRole("link", { name: "Play" }).click();
  await expect(page).toHaveURL(/\/play$/);
  await expect(page.locator("canvas")).toBeVisible();
});

test("/play draws its canvas in the browser only", async ({ page, request }) => {
  const html = await (await request.get("/play")).text();
  expect(html).not.toContain("<canvas");
  expect(html).toContain("Connecting");
  await refuseJoins(page, "unreachable");
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await page.goto("/play");
  await expect(page.locator("canvas")).toBeVisible({ timeout: 5000 });
  expect(errors).toEqual([]);
});

test("/play offers a retry when the server can't be reached", async ({ page }) => {
  await refuseJoins(page, "unreachable");
  await page.goto("/play");
  await expect(page.getByRole("heading", { name: "Couldn’t connect" })).toBeVisible();
  const retried = page.waitForRequest("**/matchmake/**");
  await page.getByRole("button", { name: "Retry" }).click();
  await retried;
  await expect(page.getByRole("heading", { name: "Couldn’t connect" })).toBeVisible();
});

test("an outdated page asks for a refresh and doesn't join (F1 AC4)", async ({ page }) => {
  await refuseJoins(page, { status: 426, body: { code: 426, error: "This game client is out of date." } });
  await page.goto("/play");
  await expect(page.getByRole("heading", { name: "A new version is available" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh" })).toBeVisible();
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
