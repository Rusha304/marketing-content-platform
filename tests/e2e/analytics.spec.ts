import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { addMember, ready } from "./helpers";
import { axeBothThemes, connectMock, freshWorkspace, useEnglish, useKorean } from "./insights-helpers";

/** Starts a sync from the board and waits until the import has landed. */
async function syncNow(page: Page, ws: string, expected: number) {
  await page.goto(`/${ws}/analytics?days=180`);
  await ready(page);
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByText("Sync started.", { exact: false })).toBeVisible();
  await expect(async () => {
    await page.goto(`/${ws}/analytics?days=180`);
    await expect(page.getByTestId("leaderboard-row")).toHaveCount(expected, { timeout: 2_000 });
  }).toPass({ timeout: 90_000, intervals: [2_000] });
  await ready(page);
}

test("an Instagram import fills the board, and correcting a type changes the chart", async ({ page }) => {
  test.setTimeout(240_000);
  const ws = await freshWorkspace(page, "analytics");

  // Before anything is connected the board says what goes there.
  await page.goto(`/${ws}/analytics`);
  await ready(page);
  await expect(page.getByTestId("analytics-empty")).toBeVisible();
  const findings = await axeBothThemes(page, "analytics (empty)");

  await connectMock(page, ws, "Instagram");
  await syncNow(page, ws, 36);

  // Demo data is labelled as such; the totals, charts and the account say what they hold.
  await expect(page.getByText(/^Demo data\./)).toBeVisible();
  await expect(page.getByTestId("analytics-accounts").locator('[data-sync="ok"]')).toContainText("36 items");
  await expect(page.locator('[data-kpi="items"]')).toContainText("36");
  await expect(page.getByTestId("views-chart-summary")).toContainText("36 items");
  await expect(page.getByTestId("type-chart-summary")).toContainText(/has the highest median views/);
  await expect(page.getByTestId("heatmap-summary")).toContainText(/did best|Not enough/);
  findings.push(...(await axeBothThemes(page, "analytics")));

  // Every chart has its numbers as a table.
  const byType = page.getByTestId("type-chart");
  await byType.getByRole("button", { name: "View as table" }).click();
  const entertaining = byType.locator("tbody tr", { hasText: "Entertaining" });
  const before = Number(await entertaining.locator("td").first().innerText());
  expect(before).toBeGreaterThan(0);

  // Correcting one entertaining item's type moves it to another type.
  const row = page.locator('[data-testid="leaderboard-row"][data-content-type="entertaining"]').filter({ hasText: /Reel/ }).last();
  const id = await row.getAttribute("data-item");
  // Only items at least 14 days old are compared; pick one that is.
  await row.getByLabel(/Content type for/).selectOption("behind_the_scenes");
  await row.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Content type saved")).toBeVisible();
  await expect(page.locator(`[data-testid="leaderboard-row"][data-item="${id}"]`)).toHaveAttribute("data-content-type", "behind_the_scenes");
  await page.reload();
  await ready(page);
  await page.getByTestId("type-chart").getByRole("button", { name: "View as table" }).click();
  const after = page.getByTestId("type-chart").locator("tbody tr", { hasText: "Entertaining" });
  const matured = await page.locator(`[data-testid="leaderboard-row"][data-item="${id}"]`).innerText();
  const expected = matured.includes("Maturing") ? before : before - 1;
  await expect(after.locator("td").first()).toHaveText(String(expected));

  // An item's details, with how its views grew.
  await page.locator(`[data-testid="leaderboard-row"][data-item="${id}"]`).getByRole("link").first().click();
  const sheet = page.getByTestId("item-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("Behind the scenes");
  await expect(sheet).toContainText("Chosen by a person");
  await expect(sheet).toContainText(/views on/);
  await expect(page).toHaveURL(new RegExp(`item=${id}`));
  findings.push(...(await axeBothThemes(page, "analytics item")));
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page).not.toHaveURL(/item=/);

  // Filters live in the URL.
  await page.getByLabel("Content type", { exact: true }).selectOption("promotional");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/type=promotional/);
  await expect(page.locator('[data-testid="leaderboard-row"]:not([data-content-type="promotional"])')).toHaveCount(0);

  // CSV export, with the same filters, safe to open in a spreadsheet.
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export CSV" }).click();
  const file = await download;
  const csv = readFileSync((await file.path())!, "utf8");
  const lines = csv.trim().split(/\r\n/);
  expect(lines[0]).toContain("posted,provider,account,origin,media,content_type");
  expect(lines.length - 1).toBeGreaterThan(0);
  expect(lines.slice(1).every((line) => line.includes(",promotional,"))).toBe(true);

  // The same board in Korean.
  await page.goto(`/${ws}/analytics?days=180`);
  await ready(page);
  await useKorean(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("분석");
  findings.push(...(await axeBothThemes(page, "analytics (ko)")));
  await useEnglish(page);

  // The dashboard shows the views of the last 30 days and leads to the board.
  await page.goto(`/${ws}/dashboard`);
  await ready(page);
  await expect(page.getByTestId("dashboard-views")).toBeVisible();
  await page.getByTestId("dashboard-views").getByRole("link", { name: "Open analytics" }).click();
  await expect(page).toHaveURL(new RegExp(`/${ws}/analytics$`));

  expect(findings).toEqual([]);
});

test("reviewers read the board but cannot sync or relabel", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const ws = await freshWorkspace(page, "analytics-roles");
  await connectMock(page, ws, "Facebook");
  await syncNow(page, ws, 24);

  const other = await addMember(page, browser, "reviewer");
  await other.goto(`/${ws}/analytics?days=180`);
  await ready(other);
  await expect(other.getByTestId("leaderboard-row")).toHaveCount(24);
  await expect(other.getByRole("button", { name: "Sync now" })).toHaveCount(0);
  await expect(other.getByLabel(/Content type for/)).toHaveCount(0);
  await other.close();
});
