/**
 * Smoke tests (FTEST-02): the web app serves its pages and its health endpoint.
 * The game server has its own end-to-end tests in the backend repository.
 */
import { expect, test } from "@playwright/test";

test("the home page renders", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Hello from Project Arena" })).toBeVisible();
});

test("the web health endpoint responds", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.ok()).toBe(true);
  expect(await res.json()).toMatchObject({ status: "ok" });
});
