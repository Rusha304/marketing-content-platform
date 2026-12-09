import { expect, test, type Page } from "@playwright/test";
import { confirmAgreedFacts, postsWritten, ready, signUp, uniqueEmail, workspaceId } from "./helpers";

// Posts written by AI: a new workspace's campaign stops after writing, so a
// person can read the posts before they are designed. In mock mode a
// sentence saying "guaranteed" counts as one no fact backs.

test.describe.configure({ timeout: 150_000 });

/** With E2E_SHOTS set to a folder, the run also saves pictures of these screens there, for a person to look at. */
async function shot(page: Page, name: string) {
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png`, fullPage: true });
}

async function writtenCampaign(page: Page) {
  await signUp(page, uniqueEmail("written"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  await page.goto(`/${ws}/library`);
  await ready(page);
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/notes.docx");
  await expect(page.getByTestId("source-row").locator("[data-status]")).toHaveAttribute("data-status", "ready", { timeout: 45_000 });
  await confirmAgreedFacts(page, ws);
  await page.goto(`/${ws}/campaigns`);
  await ready(page);
  await page.getByRole("link", { name: "New campaign" }).click();
  await ready(page);
  await page.getByLabel("Campaign name").fill("Spring sale");
  await page.getByLabel("Audience").fill("Neighbourhood shoppers");
  await page.getByLabel("Objective", { exact: true }).selectOption("promotion");
  await page.getByLabel("What should readers do?").selectOption("learn_more");
  await shot(page, "1-campaign-form-key-details");
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  return ws;
}

test("written posts open in a dialog over the progress, a sentence nothing backs can be removed, and the step can be skipped next time", async ({ page }) => {
  const ws = await writtenCampaign(page);

  // Written and checked: the progress stays on screen, and the posts open over it.
  const review = page.getByRole("dialog", { name: "Your posts are written" });
  await expect(review).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("campaign-progress")).toHaveAttribute("data-stage", "written");
  await expect(page.getByText("Waiting for you", { exact: true })).toBeVisible();
  await expect(review.getByTestId("written-tab")).toHaveCount(4);
  await expect(review.getByTestId("design-written")).toBeEnabled();
  await ready(page);
  const card = review.getByTestId("post-card");
  await expect(card.getByTestId("post-caption")).toBeVisible();
  await expect(review.getByText(/\/10/)).toHaveCount(0);
  await shot(page, "2-posts-written-by-ai");

  // Closed, it waits behind a button in the progress panel; the posts show their own words there.
  await page.keyboard.press("Escape");
  await expect(review).toBeHidden();
  await expect(page.getByTestId("written-preview").first()).toBeVisible();
  await shot(page, "2b-progress-waiting");
  await page.getByTestId("open-written").click();
  await expect(review).toBeVisible();

  // A person's edit is checked again; a promise no fact makes is pointed out, and can be taken out.
  await card.getByTestId("edit-written").click();
  await card.getByTestId("copy-editor").getByLabel("Caption").fill("Fresh bread every morning. Results guaranteed.");
  await card.getByTestId("copy-editor").getByRole("button", { name: "Save copy" }).click();
  const unsure = card.locator('[data-testid="flag"][data-detail="statement"]');
  await expect(unsure).toContainText("Not found in your files:", { timeout: 60_000 });
  await expect(unsure).toContainText("Results guaranteed.");
  await expect(card.getByTestId("unsure-sentence")).toHaveText("Results guaranteed.");
  await shot(page, "3-sentence-not-in-your-files");
  await unsure.getByTestId("remove-sentence").click();
  await expect(card.getByTestId("post-caption")).toHaveText("Fresh bread every morning.", { timeout: 60_000 });
  await expect(card.locator('[data-testid="flag"][data-detail="statement"]')).toHaveCount(0);

  // Designed on request, the progress moves on; and next time the step is skipped.
  await expect(review.getByTestId("design-written")).toBeEnabled({ timeout: 60_000 });
  await review.getByTestId("skip-written").check();
  await postsWritten(page, 90_000);
  await expect(page.getByTestId("post-card").first().getByTestId("post-action")).toBeVisible();
  await shot(page, "4-finished-posts");

  await page.goto(`/${ws}/settings`);
  await ready(page);
  await expect(page.getByLabel("Show posts before designing")).not.toBeChecked();
});
