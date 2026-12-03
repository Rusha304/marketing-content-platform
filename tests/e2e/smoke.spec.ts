import { expect, test } from "@playwright/test";

test("signed-out visitors see the product page, and other pages send them to sign in", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Fact-checked marketing posts in six languages" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Create a free workspace" })).toHaveAttribute("href", "/signup");
  await page.goto("/workspaces/new");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("heading", { name: "Sign in to your account" })).toBeVisible();
});

test("the health endpoint confirms the migrations are applied", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  // The tests run with offline AI, which the endpoint reports.
  expect(await response.json()).toEqual({ database: "ready", aiMock: true });
});
