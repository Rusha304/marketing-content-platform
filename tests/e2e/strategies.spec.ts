import { expect, test, type Page } from "@playwright/test";
import { ready } from "./helpers";
import { addFacts, axeBothThemes, connectMock, freshWorkspace, useEnglish, useKorean } from "./insights-helpers";

/** Connects mock Instagram and Facebook accounts, syncs them, and waits for the recommendations the sync computes. */
async function measuredWorkspace(page: Page) {
  const ws = await freshWorkspace(page, "strategies");
  await connectMock(page, ws, "Instagram");
  await connectMock(page, ws, "Facebook");
  await page.goto(`/${ws}/analytics?days=180`);
  await ready(page);
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(async () => {
    await page.goto(`/${ws}/strategies`);
    await expect(page.getByTestId("recommendation").first()).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 120_000, intervals: [3_000] });
  await ready(page);
  return ws;
}

test("measured results lead to a recommendation, and the recommendation to a campaign of that type", async ({ page }) => {
  test.setTimeout(300_000);
  const ws = await measuredWorkspace(page);
  await addFacts(page, ws);
  await page.goto(`/${ws}/strategies`);
  await ready(page);

  // The planted effects: entertaining wins views, promotional loses them.
  const entertaining = page.locator('[data-testid="recommendation"][data-kind="do_more"]').filter({ hasText: "Entertaining" }).first();
  await expect(entertaining).toBeVisible();
  await expect(entertaining).toContainText(/90% interval/);
  await expect(page.locator('[data-testid="recommendation"][data-kind="do_less"]').filter({ hasText: "Promotional" })).not.toHaveCount(0);
  await expect(page.getByText(/not what caused them/)).toBeVisible();
  const findings = await axeBothThemes(page, "recommendations");

  // The dashboard leads with the strongest one, a "do more", and links to the rest.
  await page.goto(`/${ws}/dashboard`);
  await ready(page);
  const top = page.getByTestId("dashboard-recommendation");
  await expect(top.locator('[data-testid="recommendation"]')).toHaveAttribute("data-kind", "do_more");
  await top.getByRole("link", { name: /in Strategies/ }).click();
  await expect(page).toHaveURL(`/${ws}/strategies`);
  await ready(page);

  // Create campaign from this: the type (and language, when the card names one) are filled in.
  await entertaining.getByRole("link", { name: "Create campaign from this" }).click();
  await expect(page).toHaveURL(/\/campaigns\/new\?recommendation=/);
  await ready(page);
  await expect(page.getByTestId("from-recommendation")).toContainText("Entertaining");
  await expect(page.getByRole("radio", { name: /^Entertaining/ })).toBeChecked();
  findings.push(...(await axeBothThemes(page, "new campaign from a recommendation")));
  await page.getByLabel("Campaign name").fill("More of what works");
  await page.getByLabel("Audience").fill("Neighbourhood shoppers");
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Posts written", { exact: true })).toBeVisible({ timeout: 60_000 });
  await ready(page);
  await expect(page.getByTestId("campaign-content-type")).toContainText("Entertaining");
  const cards = page.getByTestId("post-card");
  await expect(cards.first()).toBeVisible();
  await expect(cards.locator('[data-content-type="entertaining"]')).toHaveCount(await cards.count());

  // The same pages in Korean.
  await page.goto(`/${ws}/strategies`);
  await ready(page);
  await useKorean(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("전략");
  findings.push(...(await axeBothThemes(page, "recommendations (ko)")));
  await useEnglish(page);

  expect(findings).toEqual([]);
});

test("strategies compare side by side, can be saved, and an experiment starts one campaign per type", async ({ page }) => {
  test.setTimeout(300_000);
  const ws = await measuredWorkspace(page);

  // Compare: everything, entertaining and promotional.
  await page.goto(`/${ws}/strategies/compare`);
  await ready(page);
  await page.getByRole("checkbox", { name: "Everything posted" }).check();
  await page.getByRole("checkbox", { name: "Entertaining", exact: true }).check();
  await page.getByRole("checkbox", { name: "Promotional", exact: true }).check();
  await page.getByRole("button", { name: "Compare" }).click();
  await expect(page).toHaveURL(/s=all/);
  await expect(page.getByTestId("compare-result")).toHaveCount(3);
  await expect(page.getByTestId("compare-chart-summary")).toContainText("Entertaining did best");
  await page.getByTestId("compare-chart").getByRole("button", { name: "View as table" }).click();
  await expect(page.getByTestId("compare-chart").locator("tbody tr")).toHaveCount(3);
  const findings = await axeBothThemes(page, "compare");

  // A saved strategy appears among the choices.
  await page.getByText("New strategy").click();
  const form = page.getByTestId("strategy-form");
  await form.getByLabel("Name").fill("Korean evenings");
  await form.getByRole("checkbox", { name: "Evening" }).check();
  await form.getByRole("checkbox", { name: "Korean" }).check();
  await form.getByRole("button", { name: "Save strategy" }).click();
  await expect(page.getByText("Strategy saved")).toBeVisible();
  await expect(page.getByTestId("saved-strategies")).toContainText("Korean evenings");
  await page.reload();
  await ready(page);
  await expect(page.getByRole("checkbox", { name: "Korean evenings" })).toBeVisible();

  // Run as experiment.
  await page.goto(`/${ws}/strategies/experiments`);
  await ready(page);
  await page.getByText("Run as experiment").click();
  const experiment = page.getByTestId("experiment-form");
  await experiment.getByLabel("Experiment name").fill("Autumn test");
  await experiment.getByRole("checkbox", { name: "Entertaining" }).check();
  await experiment.getByRole("checkbox", { name: "Informative" }).check();
  await experiment.getByLabel("Audience").fill("Neighbourhood shoppers");
  await experiment.getByRole("button", { name: "Start the experiment" }).click();
  await expect(page).toHaveURL(/experiment=/);
  await ready(page);
  await expect(page.getByTestId("experiment-arm")).toHaveCount(2);
  await expect(page.getByTestId("readout-waiting")).toContainText("at least 5");
  await expect(page.getByTestId("experiment-slots").locator("li")).toHaveCount(6);
  findings.push(...(await axeBothThemes(page, "experiment")));
  await useKorean(page);
  findings.push(...(await axeBothThemes(page, "experiment (ko)")));
  await useEnglish(page);

  // Each arm is its own campaign with its type.
  await page.getByTestId("experiment-arm").filter({ hasText: "Informative" }).getByRole("link").click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("campaign-content-type")).toContainText("Informative");

  expect(findings).toEqual([]);
});
