import { expect, test } from "@playwright/test";
import { ready } from "./helpers";
import { addFacts, axeBothThemes, freshWorkspace, useEnglish, useKorean } from "./insights-helpers";

test("a campaign asks for a content type, its posts carry it, and a person can change one", async ({ page }) => {
  test.setTimeout(180_000);
  const ws = await freshWorkspace(page, "types");
  await addFacts(page, ws);

  await page.goto(`/${ws}/campaigns/new`);
  await ready(page);
  const findings = await axeBothThemes(page, "new campaign");
  await page.getByLabel("Campaign name").fill("Spring sale");
  await page.getByLabel("Audience").fill("Neighbourhood shoppers");
  await page.getByLabel("Link (optional)").fill("https://shop.example.test/spring");
  await page.getByRole("radio", { name: /^Entertaining/ }).check();
  await page.getByLabel("Tone").selectOption("playful");
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Posts written", { exact: true })).toBeVisible({ timeout: 60_000 });
  await ready(page);

  // The campaign says what it asked for, and every post carries it.
  await expect(page.getByTestId("campaign-content-type")).toContainText("Entertaining");
  await expect(page.getByTestId("campaign-content-type")).toContainText("Playful tone");
  const cards = page.getByTestId("post-card");
  await expect(cards).toHaveCount(4);
  await expect(cards.locator('[data-content-type="entertaining"]')).toHaveCount(4);

  // A person changes one post's type; it says who decided.
  await page.locator('[data-testid="post-card"][data-channel="instagram"]').getByRole("link", { name: "Review", exact: true }).click();
  await expect(page).toHaveURL(/\/posts\/[0-9a-f-]{36}$/);
  await ready(page);
  const control = page.getByTestId("post-content-type");
  await expect(control).toContainText("Entertaining");
  await expect(control).toContainText("Set by the campaign");
  findings.push(...(await axeBothThemes(page, "post with its type")));
  await control.getByLabel("Content type").selectOption("behind_the_scenes");
  await control.getByRole("button", { name: "Change type" }).click();
  await expect(page.getByText("Content type saved")).toBeVisible();
  await expect(control).toContainText("Behind the scenes");
  await expect(control).toContainText("Chosen by a person");

  // The same in Korean.
  await useKorean(page);
  await expect(control).toContainText("비하인드");
  await expect(control).toContainText("사람이 선택");
  findings.push(...(await axeBothThemes(page, "post with its type (ko)")));
  await page.goto(`/${ws}/campaigns/new`);
  await ready(page);
  await expect(page.getByRole("radio", { name: /^재미형/ })).toBeVisible();
  findings.push(...(await axeBothThemes(page, "new campaign (ko)")));
  await useEnglish(page);

  expect(findings).toEqual([]);
});

test("a campaign with no content type has its posts labelled automatically", async ({ page }) => {
  test.setTimeout(150_000);
  const ws = await freshWorkspace(page, "types-auto");
  await addFacts(page, ws);
  await page.goto(`/${ws}/campaigns/new`);
  await ready(page);
  await page.getByLabel("Campaign name").fill("Spring sale");
  await page.getByLabel("Audience").fill("Neighbourhood shoppers");
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page.getByText("Posts written", { exact: true })).toBeVisible({ timeout: 60_000 });
  await ready(page);
  await expect(page.getByTestId("campaign-content-type")).toHaveCount(0);
  await expect(page.getByTestId("post-card").locator("[data-content-type]")).toHaveCount(4);
  await page.getByTestId("post-card").first().getByRole("link", { name: "Review", exact: true }).click();
  await ready(page);
  await expect(page.getByTestId("post-content-type")).toContainText("Detected automatically");
});
