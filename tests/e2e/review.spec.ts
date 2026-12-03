import { expect, test, type Page } from "@playwright/test";
import { addMember, confirmAgreedFacts, ready, signUp, uniqueEmail, workspaceId } from "./helpers";

/** Signs up, adds notes.docx as a fact source and writes an English campaign in mock mode. */
async function campaign(page: Page) {
  await signUp(page, uniqueEmail("review"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  await page.goto(`/${ws}/library`);
  await ready(page);
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/notes.docx");
  await expect(page.getByTestId("source-row").locator("[data-status]")).toHaveAttribute("data-status", "ready", { timeout: 45_000 });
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
  return ws;
}

/** Opens the review page of the English Facebook post and returns its address. */
async function openReview(page: Page) {
  await page.locator('[data-testid="post-card"][data-channel="facebook"][data-language="en"]').getByRole("link", { name: "Review" }).click();
  await expect(page).toHaveURL(/\/posts\/[0-9a-f-]{36}$/);
  await ready(page);
  return page.url();
}

const panel = (page: Page) => page.getByTestId("review-panel");

/** Supplies the details the mock sources leave out (an end date and terms), from the review page. */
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

test("a post goes through review: refused with open items, sent back, approved with its images, reopened as a new version", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const ws = await campaign(page);
  const reviewer = await addMember(page, browser, "reviewer");
  await page.goto(`/${ws}/campaigns`);
  await ready(page);
  await page.getByRole("link", { name: "Spring sale" }).click();
  await ready(page);
  const url = await openReview(page);

  // The owner submits; in a team, someone else approves.
  await expect(panel(page)).toHaveAttribute("data-status", "draft");
  await panel(page).getByRole("button", { name: "Submit for review" }).click();
  await expect(panel(page)).toHaveAttribute("data-status", "in_review");
  await expect(panel(page).getByText("You submitted this post, so someone else approves it.")).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Approve" })).toHaveCount(0);

  // The reviewer cannot approve while details are missing, and sends it back with a note.
  await reviewer.goto(url);
  await ready(reviewer);
  await expect(panel(reviewer).getByRole("button", { name: "Approve" })).toBeDisabled();
  await expect(panel(reviewer).getByText(/need checking before approval/)).toBeVisible();
  await panel(reviewer).getByRole("button", { name: "Request changes" }).click();
  await panel(reviewer).getByLabel("What should change?").fill("Please confirm the end date.");
  await panel(reviewer).getByRole("button", { name: "Request changes" }).click();
  await expect(panel(reviewer)).toHaveAttribute("data-status", "changes_requested");
  await expect(reviewer.getByTestId("comments")).toContainText("Please confirm the end date.");

  // The owner hears about it, supplies the details and submits again.
  await page.reload();
  await ready(page);
  await expect(page.getByRole("link", { name: /Notifications: [1-9]\d* unread/ })).toBeVisible();
  await expect(panel(page)).toHaveAttribute("data-status", "changes_requested");
  await supplyDetails(page);
  await expect(panel(page).getByRole("button", { name: "Submit for review" })).toBeEnabled({ timeout: 30_000 });
  await panel(page).getByRole("button", { name: "Submit for review" }).click();
  await expect(panel(page)).toHaveAttribute("data-status", "in_review");

  // Approval locks version 1 and exports its images from the reviewer's browser.
  await reviewer.reload();
  await ready(reviewer);
  await panel(reviewer).getByRole("button", { name: "Approve" }).click();
  await expect(panel(reviewer)).toHaveAttribute("data-status", "approved");
  await expect(reviewer.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
  await reviewer.reload();
  await ready(reviewer);
  await expect(reviewer.getByTestId("versions")).toContainText("Version 1");
  await expect(reviewer.getByTestId("versions")).toContainText("3 images exported");

  // Editing an approved post asks first, returns it to draft, and its next approval is version 2.
  await page.reload();
  await ready(page);
  await expect(page.getByRole("button", { name: "Edit copy" })).toHaveCount(0);
  await panel(page).getByRole("button", { name: "Edit approved post" }).click();
  await expect(panel(page).getByText(/Editing returns this post to draft/)).toBeVisible();
  await panel(page).getByRole("button", { name: "Edit anyway" }).click();
  await expect(panel(page)).toHaveAttribute("data-status", "draft");
  await page.getByRole("button", { name: "Edit copy" }).click();
  await page.getByTestId("copy-editor").getByLabel("Headline").fill("Spring sale, now on");
  await page.getByTestId("copy-editor").getByRole("button", { name: "Save copy" }).click();
  await expect(page.getByText("Copy saved. It's being checked again.")).toBeVisible();
  // The new copy is checked from scratch: Submit waits for that, on the refreshed page.
  await expect(panel(page).getByRole("button", { name: "Submit for review" })).toBeDisabled();
  await expect(panel(page).getByRole("button", { name: "Submit for review" })).toBeEnabled({ timeout: 30_000 });
  await panel(page).getByRole("button", { name: "Submit for review" }).click();
  await expect(panel(page)).toHaveAttribute("data-status", "in_review");
  await reviewer.reload();
  await ready(reviewer);
  await panel(reviewer).getByRole("button", { name: "Approve" }).click();
  await expect(reviewer.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
  await reviewer.reload();
  await ready(reviewer);
  await expect(reviewer.getByTestId("versions")).toContainText("Version 2");
  await reviewer.context().close();
});

test("a workspace's only member approves directly", async ({ page }) => {
  test.setTimeout(150_000);
  await campaign(page);
  await openReview(page);
  await expect(panel(page).getByRole("button", { name: "Submit for review" })).toHaveCount(0);
  await expect(panel(page).getByRole("button", { name: "Approve" })).toBeDisabled();
  await supplyDetails(page);
  await expect(panel(page).getByRole("button", { name: "Approve" })).toBeEnabled({ timeout: 30_000 });
  await panel(page).getByRole("button", { name: "Approve" }).click();
  await expect(panel(page)).toHaveAttribute("data-status", "approved");
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
});

test("reviewers review and editors edit, each only as their role allows", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const ws = await campaign(page);
  const reviewer = await addMember(page, browser, "reviewer");
  const editor = await addMember(page, browser, "editor");
  await page.goto(`/${ws}/campaigns`);
  await ready(page);
  await page.getByRole("link", { name: "Spring sale" }).click();
  await ready(page);
  const url = await openReview(page);

  await reviewer.goto(url);
  await ready(reviewer);
  await expect(reviewer.getByRole("button", { name: "Edit copy" })).toHaveCount(0);
  await expect(panel(reviewer).getByRole("button", { name: "Submit for review" })).toHaveCount(0);
  // Any member can comment.
  await reviewer.getByLabel("Add a comment").fill("Looks good so far.");
  await reviewer.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(reviewer.getByTestId("comments")).toContainText("Looks good so far.");

  await editor.goto(url);
  await ready(editor);
  await expect(editor.getByRole("button", { name: "Edit copy" })).toBeVisible();
  await panel(editor).getByRole("button", { name: "Submit for review" }).click();
  await expect(panel(editor)).toHaveAttribute("data-status", "in_review");
  await expect(panel(editor).getByText("An owner or a reviewer approves posts.")).toBeVisible();
  await expect(panel(editor).getByRole("button", { name: "Approve" })).toHaveCount(0);
  await reviewer.context().close();
  await editor.context().close();
});
