import { expect, test, type Browser, type Page } from "@playwright/test";
import { confirmAgreedFacts, postsWritten, ready, signUp, uniqueEmail, workspaceId } from "./helpers";

// Reading a source, confirming its facts and writing a campaign take longer than the default 30 seconds on a busy machine.
test.describe.configure({ timeout: 120_000 });

/** Signs up, adds notes.docx as a fact source (a price and contact details, but no end date or terms) and waits for it. */
async function withFacts(page: Page) {
  await signUp(page, uniqueEmail("campaign"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  await page.goto(`/${ws}/library`);
  await ready(page);
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/notes.docx");
  await expect(page.getByTestId("source-row").locator("[data-status]")).toHaveAttribute("data-status", "ready", {
    timeout: 45_000,
  });
  // Prices wait for a person: confirm what the checks agreed on, as the owner would.
  await confirmAgreedFacts(page, ws);
  return ws;
}

async function createCampaign(page: Page, ws: string) {
  await page.goto(`/${ws}/campaigns`);
  await ready(page);
  await page.getByRole("link", { name: "New campaign" }).click();
  await ready(page);
  await page.getByLabel("Campaign name").fill("Spring sale");
  await page.getByLabel("Audience").fill("Neighbourhood shoppers");
  await page.getByLabel("Objective", { exact: true }).selectOption("promotion");
  await page.getByLabel("What should readers do?").selectOption("learn_more");
  await page.getByLabel("Link (optional)").fill("https://shop.example.test/spring");
  await page.getByRole("checkbox", { name: "Korean" }).check();
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await postsWritten(page, 60_000);
  await ready(page);
}

const posts = (page: Page, language?: string) =>
  page.getByTestId("post-card").filter(language ? { has: page.locator(`[lang="${language}"]`) } : {});

test("a campaign is written in English and Korean, flags the missing end date, and takes it once supplied", async ({ page }) => {
  const ws = await withFacts(page);
  await createCampaign(page, ws);

  // One post per channel in each language.
  await expect(page.locator('[data-testid="post-card"][data-language="en"]')).toHaveCount(4);
  await expect(page.locator('[data-testid="post-card"][data-language="ko"]')).toHaveCount(4);
  await expect(page.locator('[data-testid="post-card"][data-language="ko"]').first()).toContainText(/[가-힣]/);

  // The end date is missing from the sources: a placeholder chip and a flag, never a guess.
  await expect(page.locator('[data-testid="placeholder-chip"][data-field="promo_end_date"]').first()).toBeVisible();
  // Asked for once for the whole campaign, not on each of its eight posts.
  await expect(page.locator('[data-testid="flag"][data-field="promo_end_date"]')).toHaveCount(1);
  await expect(page.getByTestId("missing-details")).toBeVisible();
  await expect(page.getByTestId("missing-details").getByRole("heading")).toHaveText(/^(One detail|A few details) to add$/);
  // The AI review's own notes are never shown on the posts.
  await expect(page.getByText("Worth a look")).toHaveCount(0);
  // Every number in every post comes from a cited fact.
  await expect(page.locator('[data-testid="flag"][data-kind="unverified_claim"]')).toHaveCount(0);

  // Supplying the date fixes every post, each in its own language.
  const flag = page.locator('[data-testid="flag"][data-field="promo_end_date"]').first();
  await flag.getByLabel("End date").fill("2027-03-31");
  await flag.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText(/^Updated \d+ posts$/)).toBeVisible();
  await expect(page.locator('[data-testid="placeholder-chip"][data-field="promo_end_date"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="post-card"][data-language="en"]').first()).toContainText("March 31, 2027");
  await expect(page.locator('[data-testid="post-card"][data-language="ko"]').first()).toContainText("2027년 3월 31일");
  await expect(page.getByTestId("confirmed-facts")).toContainText("March 31, 2027");
  // Once checked again, the supplied date counts as backed.
  await expect(page.locator('[data-testid="flag"][data-kind="unverified_claim"]')).toHaveCount(0);
  // A detail once supplied is in the posts, not listed again under each of them.
  await expect(page.getByText("Supplied:")).toHaveCount(0);

  // Once ready, the campaign asks once whether the look is right; "Looks great" puts that away for this campaign.
  const look = page.getByTestId("look-check");
  await expect(look).toBeVisible({ timeout: 30_000 });
  await expect(look.getByTestId("look-choice")).toHaveCount(4);
  await look.getByRole("button", { name: "Looks great" }).click();
  await expect(look).toHaveCount(0);
  await page.reload();
  await ready(page);
  await expect(page.getByTestId("post-card").first()).toBeVisible();
  await expect(look).toHaveCount(0);
});

test("a post can be rewritten to an instruction, and is checked again", async ({ page }) => {
  const ws = await withFacts(page);
  await createCampaign(page, ws);
  const card = page.locator('[data-testid="post-card"][data-language="en"][data-channel="facebook"]');
  const before = await card.getByTestId("post-caption").innerText();
  await card.getByLabel("How should it change? (optional)").fill("More formal, please");
  await card.getByRole("button", { name: "Rewrite" }).click();
  await expect(page.getByText("Rewriting the post")).toBeVisible();
  await expect(card.getByText("Being rewritten…")).toHaveCount(0, { timeout: 60_000 });
  await expect(card.getByText("Being checked…")).toHaveCount(0, { timeout: 60_000 });
  await expect(card.getByTestId("post-caption")).not.toHaveText(before);
  // The rewrite was checked again: still no unbacked number.
  await expect(card.locator('[data-testid="flag"][data-kind="unverified_claim"]')).toHaveCount(0);
});

async function addReviewer(page: Page, browser: Browser) {
  const ws = workspaceId(page);
  const email = uniqueEmail("reviewer");
  await page.goto(`/${ws}/settings/members`);
  await ready(page);
  await page.getByLabel("Their email").fill(email);
  await page.getByLabel("Their role").selectOption("reviewer");
  await page.getByRole("button", { name: "Send invite" }).click();
  const link = await page.getByTestId("invite-link").inputValue();
  const reviewer = await (await browser.newContext()).newPage();
  await signUp(reviewer, email, new URL(link).pathname);
  await reviewer.getByRole("button", { name: "Join workspace" }).click();
  await expect(reviewer).toHaveURL(`/${ws}/dashboard`);
  return reviewer;
}

test("a reviewer reads campaigns but cannot create or change them", async ({ page, browser }) => {
  const ws = await withFacts(page);
  await createCampaign(page, ws);
  const url = page.url();
  const reviewer = await addReviewer(page, browser);
  await reviewer.goto(`/${ws}/campaigns`);
  await ready(reviewer);
  await expect(reviewer.getByText("Only owners and editors can create campaigns.")).toBeVisible();
  await expect(reviewer.getByRole("link", { name: "New campaign" })).toHaveCount(0);
  await reviewer.goto(url);
  await ready(reviewer);
  await expect(posts(reviewer)).toHaveCount(8);
  await expect(reviewer.getByRole("button", { name: "Rewrite" })).toHaveCount(0);
  await expect(reviewer.getByRole("button", { name: "Add", exact: true })).toHaveCount(0);
  await expect(reviewer.getByTestId("look-check")).toHaveCount(0);
  await reviewer.context().close();
});

test("the campaign pages work in Korean", async ({ page }) => {
  await signUp(page, uniqueEmail("campaign-ko"));
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByRole("button", { name: "한국어" }).click();
  await page.getByRole("link", { name: "캠페인", exact: true }).click();
  await ready(page);
  await expect(page.getByRole("heading", { name: "캠페인", level: 1 })).toBeVisible();
  await page.getByRole("link", { name: "새 캠페인" }).click();
  await ready(page);
  await expect(page.getByLabel("캠페인 이름")).toBeVisible();
  await expect(page.getByRole("button", { name: "게시물 작성" })).toBeVisible();
});

test("the AI fills in the form, and a price switched off never reaches the posts", async ({ page }) => {
  const ws = await withFacts(page);
  await page.goto(`/${ws}/campaigns/new`);
  await ready(page);
  // The material is chosen first; the AI suggests the rest from it.
  await page.getByTestId("suggest").click();
  await expect(page.getByText("Filled in from your material. Change anything you like.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel("Campaign name")).not.toHaveValue("");
  await expect(page.getByLabel("Audience")).not.toHaveValue("");
  // The owner leaves every price out.
  await expect(page.getByTestId("key-details")).toBeVisible();
  // The details are settled in the form itself: nothing sends the person elsewhere.
  await expect(page.getByTestId("key-details").getByRole("link")).toHaveCount(0);
  await page.getByTestId("mention-price").uncheck();
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await postsWritten(page, 90_000);
  await ready(page);
  await expect(posts(page).first()).toBeVisible();
  for (const card of await posts(page).all()) await expect(card).not.toContainText("39,000");
  // Not a detail waiting for a person either.
  await expect(page.locator('[data-testid="flag"][data-field="price"]')).toHaveCount(0);
});
