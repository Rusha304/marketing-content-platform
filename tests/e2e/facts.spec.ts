import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { postsWritten, ready, serviceClient, signUp, uniqueEmail, workspaceId } from "./helpers";
import { TEST_PAGE_PORT } from "./page-server";

// Reading a source, confirming its facts and writing a campaign take longer than the default 30 seconds on a busy machine.
test.describe.configure({ timeout: 120_000 });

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
/** Serious and critical accessibility violations on the page as it is. */
async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .exclude("nextjs-portal")
    .exclude("[data-nextjs-dev-tools-button]")
    .analyze();
  return results.violations
    .filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""))
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
}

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
  // Every badge colour, light and dark, in English and Korean, passes the scan.
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await axe(page)).toEqual([]);
  // Loaded in dark, as on a dark device: switched live, the colours fade over 150 ms and a scan can catch them halfway.
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await expect(page.getByTestId("bulk-confirm")).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await page.emulateMedia({ colorScheme: "light" });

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
  // Both state a discount, so they look like one-time offers new campaigns leave out: here they are the business's own.
  const keep = page.getByTestId("offer-hint").getByRole("button", { name: "Keep as a business file" });
  await expect(async () => {
    await page.reload();
    await expect(keep).toHaveCount(2, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await keep.first().click();
  await expect(keep).toHaveCount(1);
  await keep.first().click();
  await expect(keep).toHaveCount(0);

  // A campaign written before anyone settles it: the discount waits for a person.
  await page.goto(`/${ws}/campaigns/new`);
  await ready(page);
  await page.getByLabel("Campaign name").fill("Spring sale");
  await page.getByLabel("Audience").fill("Studio clients");
  await page.getByLabel("Link (optional)").fill("https://studio.example.test/spring");
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await postsWritten(page, 90_000);
  const campaignUrl = page.url();
  const price = page.locator('[data-testid="flag"][data-field="price"]').first();
  await expect(price.getByTestId("flag-awaiting")).toBeVisible();

  // The Facts page shows the two values side by side; the person chooses the brochure's.
  await price.getByRole("link", { name: "Review facts" }).click();
  await expect(page).toHaveURL(new RegExp(`/${ws}/facts$`));
  const conflict = page.getByTestId("conflict").filter({ hasText: "Spring sale" });
  await expect(conflict).toBeVisible({ timeout: 30_000 });
  await expect(conflict.getByTestId("conflict-fact")).toHaveCount(2);
  // The conflict card, light and dark, passes the scan.
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await axe(page)).toEqual([]);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await expect(conflict).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await page.emulateMedia({ colorScheme: "light" });
  await page.reload();
  await expect(conflict).toBeVisible();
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
  // The old "Posts written" status goes first: until it does, the page still shows the last run.
  await expect(page.getByText("Posts written", { exact: true })).toBeHidden({ timeout: 30_000 });
  await postsWritten(page, 90_000);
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
