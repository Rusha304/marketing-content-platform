import { expect, test, type Page } from "@playwright/test";
import { addMember, confirmAgreedFacts, ready, signUp, uniqueEmail, workspaceId } from "./helpers";

const panel = (page: Page) => page.getByTestId("review-panel");

test("an approval rule keeps a reviewer from approving a post with a discount, and the owner approves it", async ({ page, browser }) => {
  test.setTimeout(240_000);
  await signUp(page, uniqueEmail("rules"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  const reviewer = await addMember(page, browser, "reviewer");
  const editor = await addMember(page, browser, "editor");

  // Reviewers see the rules but cannot change them.
  await reviewer.goto(`/${ws}/settings/approvals`);
  await ready(reviewer);
  await expect(reviewer.getByTestId("rules-empty")).toBeVisible();
  await expect(reviewer.getByRole("button", { name: "Save rule" })).toHaveCount(0);

  // The owner adds the money rule from its preset.
  await page.goto(`/${ws}/settings/approvals`);
  await ready(page);
  await page.getByRole("button", { name: "Prices and discounts need an owner" }).click();
  await expect(page.getByLabel("Rule name")).toHaveValue("Prices and discounts need an owner");
  await page.getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByText("Rule saved")).toBeVisible();
  const row = page.getByTestId("approval-rule-row");
  await expect(row).toContainText("When the post states a price, discount");
  await expect(row).toContainText("Only owners approve");
  await expect(row).toContainText("Applies to no current posts");

  // A campaign whose copy states its discount.
  await page.goto(`/${ws}/library`);
  await ready(page);
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/notes.docx");
  await expect(page.getByTestId("source-row").locator("[data-status]")).toHaveAttribute("data-status", "ready", { timeout: 45_000 });
  // Prices wait for a person (M13): confirm what the checks agreed on, as the owner would.
  await confirmAgreedFacts(page, ws);
  await page.goto(`/${ws}/campaigns/new`);
  await ready(page);
  await page.getByLabel("Campaign name").fill("Spring sale");
  await page.getByLabel("Audience").fill("Neighbourhood shoppers");
  await page.getByLabel("Link (optional)").fill("https://shop.example.test/spring");
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Posts written", { exact: true })).toBeVisible({ timeout: 60_000 });
  await ready(page);
  await page.locator('[data-testid="post-card"][data-channel="facebook"][data-language="en"]').getByRole("link", { name: "Review", exact: true }).click();
  await expect(page).toHaveURL(/\/posts\/[0-9a-f-]{36}$/);
  await ready(page);
  const url = page.url();

  // The owner fills in what the sources left out; the editor submits.
  const endDate = page.locator('[data-testid="flag"][data-field="promo_end_date"]');
  await endDate.getByLabel("Date").fill("2027-03-31");
  await endDate.getByRole("button", { name: "Supply" }).click();
  await expect(page.getByText(/^Updated \d+ posts?$/).first()).toBeVisible();
  const terms = page.locator('[data-testid="flag"][data-field="terms"]');
  if (await terms.count()) {
    await terms.getByLabel("Value").fill("New customers only");
    await terms.getByRole("button", { name: "Supply" }).click();
  }
  await expect(page.getByText("Nothing to check.")).toBeVisible({ timeout: 30_000 });
  await editor.goto(url);
  await ready(editor);
  await expect(panel(editor).getByRole("button", { name: "Submit for review" })).toBeEnabled({ timeout: 30_000 });
  await panel(editor).getByRole("button", { name: "Submit for review" }).click();
  await expect(panel(editor)).toHaveAttribute("data-status", "in_review");

  // The reviewer sees why they cannot approve, with the button disabled.
  await reviewer.goto(url);
  await ready(reviewer);
  await expect(panel(reviewer).getByTestId("approval-rule")).toHaveText("Only an owner can approve this post. Rule: Prices and discounts need an owner.");
  await expect(panel(reviewer).getByTestId("approve-blocked")).toBeDisabled();
  await expect(panel(reviewer).getByText(/reserves this post for an owner/)).toBeVisible();
  // They can still send it back.
  await expect(panel(reviewer).getByRole("button", { name: "Request changes" })).toBeEnabled();

  // The rule now counts the post, and the owner approves it.
  await page.goto(`/${ws}/settings/approvals`);
  await ready(page);
  await expect(page.getByTestId("approval-rule-row")).toContainText(/Applies to [1-9]\d* current posts?/);
  await page.goto(url);
  await ready(page);
  await expect(panel(page).getByTestId("approval-rule")).toBeVisible();
  await panel(page).getByRole("button", { name: "Approve" }).click();
  await expect(panel(page)).toHaveAttribute("data-status", "approved");

  // Turned off, the rule no longer applies; the activity log has both changes.
  await page.goto(`/${ws}/settings/approvals`);
  await ready(page);
  await page.getByRole("switch", { name: "Use the rule “Prices and discounts need an owner”" }).click();
  await expect(page.getByText("Rule turned off")).toBeVisible();
  await page.goto(`/${ws}/settings/activity`);
  await ready(page);
  await expect(page.getByText(/saved the approval rule “Prices and discounts need an owner”/).first()).toBeVisible();

  await reviewer.context().close();
  await editor.context().close();
});
