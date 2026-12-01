import { expect, test } from "@playwright/test";

test("the home page reports a live database and mock mode", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Marketing Content Platform" }),
  ).toBeVisible();

  const row = (label: string) =>
    page.getByRole("definition").and(
      page.locator(`dt:text-is("${label}") + dd`),
    );
  await expect(row("Database")).toHaveText("Connected");
  await expect(row("AI providers")).toHaveText("Mock mode");
  await expect(row("Social channels")).toHaveText("Mock mode");
});

test("the health endpoint confirms the migration is applied", async ({
  request,
}) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ database: "ready" });
});
