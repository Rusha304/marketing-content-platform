import { expect, test, type Page } from "@playwright/test";
import { ready, serviceClient, signUp, uniqueEmail, workspaceId } from "./helpers";
import { TEST_PAGE_PORT } from "./page-server";

// Independent fact checks: every fact is checked twice, prices, discounts and
// dates wait for a person, and a disagreement between sources is settled on
// the Facts page, after which the campaign is written again with the value
// the person chose.

async function addBrochure(page: Page) {
  await signUp(page, uniqueEmail("facts"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  await page.goto(`/${ws}/library`);
  await ready(page);
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/brochure.pdf");
  await expect(page.getByTestId("source-row").first().locator("[data-status]")).toHaveAttribute("data-status", "ready", { timeout: 45_000 });
  return ws;
}

/** The row whose value is exactly this, not one whose quoted evidence mentions it. */
const row = (page: Page, value: string) => page.locator(`[data-testid="fact-row"][data-value="${value}"]`);

test("facts are checked twice, and show what each check found", async ({ page }) => {
  const ws = await addBrochure(page);
  await page.getByRole("link", { name: "Facts" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/${ws}/facts$`));
  await expect(page.getByTestId("bulk-confirm")).toBeVisible({ timeout: 45_000 });

  // The brochure gives the plan two prices in one sentence, so a second reading cannot vouch for $39.
  await expect(row(page, "$39")).toHaveAttribute("data-check", "disagreed");
  await expect(row(page, "$39")).toContainText("Read again as KRW 49,000");
  // The discount agrees, but discounts always wait for a person; where it is written is shown.
  await expect(row(page, "20% off")).toHaveAttribute("data-check", "agreed");
  await expect(row(page, "20% off").getByTestId("evidence").locator("mark")).toHaveText("20% off");

  // The phone number agreed and is not a price or a date: the AI may already use it.
  await page.getByTestId("facts-tab-in-use").click();
  await expect(page).toHaveURL(/tab=in-use/);
  await expect(row(page, "+82 2 1234 5678")).toHaveAttribute("data-check", "agreed");
});

test("a disagreement between sources is settled, the posts are written again and cite the chosen value", async ({ page }) => {
  test.setTimeout(240_000);
  const ws = await addBrochure(page);
  await page.getByLabel("Page address").fill(`http://127.0.0.1:${TEST_PAGE_PORT}/flyer`);
  await page.getByRole("button", { name: "Add page" }).click();
  await expect(page.getByTestId("source-row").filter({ hasText: "Spring flyer" }).locator("[data-status]")).toHaveAttribute("data-status", "ready", {
    timeout: 45_000,
  });

  // A campaign written before anyone settles it: the discount waits for a person.
  await page.goto(`/${ws}/campaigns/new`);
  await ready(page);
  await page.getByLabel("Campaign name").fill("Spring sale");
  await page.getByLabel("Audience").fill("Studio clients");
  await page.getByLabel("Link (optional)").fill("https://studio.example.test/spring");
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Posts written", { exact: true })).toBeVisible({ timeout: 90_000 });
  const campaignUrl = page.url();
  const price = page.locator('[data-testid="flag"][data-field="price"]').first();
  await expect(price.getByTestId("flag-awaiting")).toBeVisible();

  // The Facts page shows the two values side by side; the person chooses the brochure's.
  await price.getByRole("link", { name: "Review facts" }).click();
  await expect(page).toHaveURL(new RegExp(`/${ws}/facts$`));
  const conflict = page.getByTestId("conflict").filter({ hasText: "Spring sale" });
  await expect(conflict).toBeVisible({ timeout: 30_000 });
  await expect(conflict.getByTestId("conflict-fact")).toHaveCount(2);
  await conflict.getByTestId("conflict-fact").filter({ hasText: "20% off" }).getByRole("button", { name: /^Use this value: 20% off from / }).click();
  await expect(page.getByText("Using 20% off. The other values are rejected.")).toBeVisible();
  await expect(page.getByTestId("conflicts")).toHaveCount(0);
  await page.getByTestId("facts-tab-rejected").click();
  await expect(row(page, "25% off")).toBeVisible();

  // The campaign's posts are checked again: the detail is confirmed now, so they are written again.
  await page.goto(campaignUrl);
  await ready(page);
  await expect(async () => {
    await page.reload();
    await expect(page.getByTestId("flag-confirmed-since").first()).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  const again = page.getByTestId("write-again");
  await again.getByRole("button", { name: "Write the posts again" }).click();
  await expect(again.getByRole("alert")).toContainText("Write every post again");
  await again.getByRole("button", { name: "Write the posts again" }).click();
  await expect(page.getByText("Posts written", { exact: true })).toBeVisible({ timeout: 90_000 });
  await ready(page);
  await expect(page.locator('[data-testid="flag"][data-field="price"]')).toHaveCount(0);
  await expect(page.getByTestId("post-card").first()).toContainText("20%");

  // Every post cites the fact the person chose, and nothing in them is unbacked.
  const db = serviceClient();
  const chosen = await db.from("facts").select("id").eq("workspace_id", ws).eq("value_text", "20% off").eq("status", "confirmed").single();
  const posts = await db.from("post_variants").select("claims").eq("workspace_id", ws);
  expect(posts.data!.length).toBeGreaterThan(0);
  for (const post of posts.data!) {
    expect((post.claims as { factId: string | null }[]).map((claim) => claim.factId)).toContain(chosen.data!.id);
  }
  await expect(page.locator('[data-testid="flag"][data-kind="unverified_claim"]')).toHaveCount(0);
});
