import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { confirmAgreedFacts, ready, signUp, uniqueEmail, workspaceId } from "./helpers";

// Content languages: a campaign written in English, Japanese and Hindi, its
// languages compared side by side, and its graphics drawn with each script's
// face.

async function campaignInThreeLanguages(page: Page) {
  await signUp(page, uniqueEmail("languages"));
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
  await page.getByRole("checkbox", { name: "Japanese" }).check();
  await page.getByRole("checkbox", { name: "Hindi" }).check();
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Posts written", { exact: true })).toBeVisible({ timeout: 90_000 });
  await ready(page);
  return { ws, url: page.url() };
}

const axe = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).exclude("nextjs-portal").analyze()).violations
    .filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""))
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);

test("a campaign in English, Japanese and Hindi is compared side by side", async ({ page }) => {
  test.setTimeout(240_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { url } = await campaignInThreeLanguages(page);
  await expect(page.locator('[data-testid="post-card"][data-language="ja"]').first()).toContainText("です");
  await expect(page.locator('[data-testid="post-card"][data-language="hi"]').first()).toContainText("।");

  await page.getByRole("link", { name: "Languages" }).click();
  await expect(page).toHaveURL(`${url}/languages`);
  await ready(page);
  const columns = page.getByTestId("compare-column");
  await expect(columns).toHaveCount(3);
  await expect(columns.nth(1)).toHaveAttribute("data-language", "ja");
  // The copy is marked as Japanese, so the browser picks a Japanese face and line breaking.
  await expect(columns.nth(1).getByTestId("compare-caption").locator("xpath=ancestor-or-self::*[@lang][1]")).toHaveAttribute("lang", "ja");
  // The register is read from the copy, and the notes say why it reads that way.
  await expect(columns.nth(1).getByTestId("compare-register")).toHaveAttribute("data-level", "polite");
  await expect(columns.nth(1).getByTestId("compare-why")).toContainText("Polite です and ます forms");
  await expect(columns.nth(2).getByTestId("compare-why")).toContainText("Indian grouping");
  // The same price, as each language wrote it.
  await expect(page.getByTestId("fact-form-row").first()).toBeVisible();

  // Two languages and another channel, from the address.
  await page.getByRole("checkbox", { name: "Hindi" }).uncheck();
  await page.getByLabel("Channel").selectOption("bluesky");
  await page.getByRole("button", { name: "Compare" }).click();
  await expect(page).toHaveURL(/channel=bluesky/);
  await expect(page.getByTestId("compare-column")).toHaveCount(2);

  expect(await axe(page)).toEqual([]);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await ready(page);
  expect(await axe(page)).toEqual([]);
  await page.emulateMedia({ colorScheme: "light" });
  await page.getByRole("button", { name: "한국어" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  await ready(page);
  await expect(page.getByRole("heading", { name: "언어별 비교", level: 1 })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  // At phone width the fact table scrolls sideways inside a region the keyboard can reach.
  await page.setViewportSize({ width: 375, height: 800 });
  expect(await axe(page)).toEqual([]);
});

test("a Japanese graphic loads the Japanese face before it is drawn and exported", async ({ page }) => {
  test.setTimeout(240_000);
  await campaignInThreeLanguages(page);
  const card = page.locator('[data-testid="post-card"][data-channel="facebook"][data-language="ja"]');
  await card.getByRole("link", { name: "Review", exact: true }).click();
  await expect(page).toHaveURL(/\/posts\/[0-9a-f-]{36}$/);
  await page.goto(`${page.url()}/design`);
  await expect(page.getByTestId("design-canvas")).toBeVisible({ timeout: 20_000 });
  // A face of the family actually loaded (check() alone is also true for a family nobody declared).
  await expect
    .poll(() => page.evaluate(() => [...document.fonts].some((face) => face.family.replace(/["']/g, "") === "Noto Sans JP" && face.status === "loaded")), {
      timeout: 20_000,
    })
    .toBe(true);
  // The export draws with the same faces: the download is a real image.
  await page.getByRole("button", { name: "Download" }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Download Square 1:1" }).click()]);
  expect(file.suggestedFilename()).toMatch(/1x1\.jpg$/);
  expect((await readFile(await file.path())).subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
});

test("the campaign form allows five languages, and says so when typed tags go past that", async ({ page }) => {
  await signUp(page, uniqueEmail("languages-limit"));
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto(`/${workspaceId(page)}/campaigns/new`);
  await ready(page);
  for (const name of ["Korean", "Spanish", "Japanese", "Hindi"]) await page.getByRole("checkbox", { name }).check();
  await expect(page.getByRole("checkbox", { name: "Simplified Chinese" })).toBeDisabled();
  await expect(page.getByTestId("languages-full")).toHaveText("You've chosen 5 languages. Remove one to choose another.");
  await page.getByLabel("Other languages (optional)").fill("fr");
  await expect(page.getByTestId("languages-full")).toHaveText("You've chosen 6 languages. Remove 1 language to stay within 5.");
  await page.getByRole("checkbox", { name: "Hindi" }).uncheck();
  await expect(page.getByTestId("languages-full")).toHaveText("You've chosen 5 languages. Remove one to choose another.");
});
