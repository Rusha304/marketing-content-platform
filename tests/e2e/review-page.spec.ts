import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { addMember, confirmAgreedFacts, ready, signUp, uniqueEmail, workspaceId } from "./helpers";

/** Signs up, adds notes.docx as a fact source and writes an English campaign in mock mode. */
async function campaign(page: Page) {
  await signUp(page, uniqueEmail("queue"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  await page.goto(`/${ws}/library`);
  await ready(page);
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/notes.docx");
  await expect(page.getByTestId("source-row").locator("[data-status]")).toHaveAttribute("data-status", "ready", { timeout: 45_000 });
  await confirmAgreedFacts(page, ws);
  await page.goto(`/${ws}/campaigns/new`);
  await ready(page);
  await page.getByLabel("Campaign name").fill("Queue sale");
  await page.getByLabel("Audience").fill("Neighbourhood shoppers");
  await page.getByLabel("Link (optional)").fill("https://shop.example.test/queue");
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Posts written", { exact: true })).toBeVisible({ timeout: 60_000 });
  await ready(page);
  return { ws, campaignUrl: page.url() };
}

/** Supplies the details the mock sources leave out, so the post can be approved. */
async function supplyDetails(page: Page) {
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
}

test("an editor's submitted post waits on the Review page and moves to Approved when a reviewer approves it", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { ws, campaignUrl } = await campaign(page);
  const editor = await addMember(page, browser, "editor");
  const reviewer = await addMember(page, browser, "reviewer");

  // The owner clears the items to check on the English Facebook post.
  await page.goto(campaignUrl);
  await ready(page);
  await page.locator('[data-testid="post-card"][data-channel="facebook"][data-language="en"]').getByRole("link", { name: "Review" }).click();
  await expect(page).toHaveURL(/\/posts\/[0-9a-f-]{36}$/);
  await ready(page);
  const postUrl = page.url();
  const postId = postUrl.split("/").pop()!;
  await supplyDetails(page);

  // The editor submits it.
  await editor.goto(postUrl);
  await ready(editor);
  const submit = editor.getByTestId("review-panel").getByRole("button", { name: "Submit for review" });
  await expect(submit).toBeEnabled({ timeout: 30_000 });
  await submit.click();
  await expect(editor.getByTestId("review-panel")).toHaveAttribute("data-status", "in_review");

  // The editor's Review page shows it, with no approve button and no badge.
  await editor.goto(`/${ws}/review`);
  await ready(editor);
  const editorRow = editor.locator(`[data-testid="queue-row"][data-post="${postId}"]`);
  await expect(editorRow).toBeVisible();
  await expect(editorRow.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(editorRow.getByRole("button", { name: "Take back" })).toBeVisible();
  await expect(editor.getByTestId("review-badge")).toHaveCount(0);

  // The reviewer sees it waiting, with the count on the sidebar.
  await reviewer.goto(`/${ws}/review`);
  await ready(reviewer);
  await expect(reviewer.getByRole("heading", { name: "Review", level: 1 })).toBeVisible();
  await expect(reviewer.getByTestId("review-badge")).toHaveText("1");
  await expect(reviewer.getByRole("tab", { name: /Waiting for review/ })).toHaveAttribute("aria-selected", "true");
  const row = reviewer.locator(`[data-testid="queue-row"][data-post="${postId}"]`);
  await expect(row).toBeVisible();
  await expect(row.getByTestId("queue-status")).toHaveAttribute("data-status", "in_review");
  await expect(row.getByRole("link", { name: "Queue sale" })).toBeVisible();
  await expect(row.getByTestId("queue-thumbnail")).toHaveAttribute("data-ready", "true", { timeout: 15_000 });

  const scan = await new AxeBuilder({ page: reviewer }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(scan.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);

  // Phone width with every button showing: no sideways scroll.
  await reviewer.setViewportSize({ width: 375, height: 800 });
  await expect.poll(() => reviewer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await reviewer.setViewportSize({ width: 1280, height: 720 });

  // Approving moves it off the tab without a reload, and the badge clears.
  await row.getByRole("button", { name: "Approve" }).click();
  await expect(reviewer.getByText("Approved", { exact: true }).first()).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(reviewer.getByTestId("review-badge")).toHaveCount(0);
  await expect(reviewer.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });

  await reviewer.getByRole("tab", { name: /^Approved/ }).click();
  await expect(reviewer).toHaveURL(/\?tab=approved$/);
  const approved = reviewer.locator(`[data-testid="queue-row"][data-post="${postId}"]`);
  await expect(approved).toBeVisible();
  await expect(approved.getByTestId("queue-status")).toHaveAttribute("data-status", "approved");

  // The tab survives a reload, since it lives in the address.
  await reviewer.reload();
  await ready(reviewer);
  await expect(reviewer.getByRole("tab", { name: /^Approved/ })).toHaveAttribute("aria-selected", "true");
  await expect(approved).toBeVisible();

  // Phone width: no sideways scroll.
  await reviewer.setViewportSize({ width: 375, height: 800 });
  await expect.poll(() => reviewer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
