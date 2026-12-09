import { expect, test, type Page } from "@playwright/test";
import { confirmAgreedFacts, postsWritten, ready, signUp, uniqueEmail, workspaceId } from "./helpers";

// A campaign is one post: the writer offers a few options in a dialog over the
// progress, a person picks one, and it goes on every channel with one look.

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

test("a campaign's post is picked from a few options over the progress, then runs on every channel, and the step can be skipped next time", async ({ page }) => {
  const ws = await writtenCampaign(page);

  // The options open over the progress, which stays on screen.
  const pick = page.getByRole("dialog", { name: "Pick your post" });
  await expect(pick).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("campaign-progress")).toHaveAttribute("data-stage", "written");
  await expect(page.getByText("Waiting for you", { exact: true })).toBeVisible();
  const options = pick.getByTestId("post-option");
  await expect(options.first()).toBeVisible();
  expect(await options.count()).toBeGreaterThanOrEqual(2);
  await ready(page);
  await shot(page, "2-pick-your-post");

  // Closed, it waits behind a button in the progress panel.
  await page.keyboard.press("Escape");
  await expect(pick).toBeHidden();
  await shot(page, "2b-progress-waiting");
  await page.getByTestId("open-written").click();
  await expect(pick).toBeVisible();

  // The second option, picked: it goes on every channel.
  const second = options.nth(1);
  await second.click();
  await expect(second).toHaveAttribute("data-selected", "true");
  const headline = (await second.locator("span.text-base").innerText()).trim();
  await pick.getByTestId("skip-written").check();
  await postsWritten(page, 90_000);
  const headlines = page.getByTestId("post-card").getByTestId("post-headline");
  await expect(headlines.first()).toBeVisible();
  for (const text of await headlines.allInnerTexts()) expect(text.trim()).toBe(headline);
  await shot(page, "4-finished-posts");

  await page.goto(`/${ws}/settings`);
  await ready(page);
  await expect(page.getByLabel("Show posts before designing")).not.toBeChecked();
});
