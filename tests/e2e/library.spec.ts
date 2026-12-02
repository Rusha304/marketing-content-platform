import { expect, test, type Page } from "@playwright/test";
import { alerts, ready, signUp, uniqueEmail, workspaceId } from "./helpers";

async function openLibrary(page: Page) {
  await signUp(page, uniqueEmail("library"));
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByRole("link", { name: "Library" }).click();
  await expect(page).toHaveURL(/\/library$/);
  await ready(page);
}

const row = (page: Page, name: string) => page.getByTestId("source-row").filter({ hasText: name });

async function waitForStatus(page: Page, name: string, status: string) {
  await expect(row(page, name).locator("[data-status]")).toHaveAttribute("data-status", status, { timeout: 45_000 });
}

test("a PDF is read into facts with their page, which can be confirmed, rejected and edited", async ({ page }) => {
  await openLibrary(page);
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/brochure.pdf");
  await expect(page.getByTestId("upload-list")).toContainText("Uploaded");
  await waitForStatus(page, "brochure.pdf", "ready");
  await expect(row(page, "brochure.pdf")).toContainText("3 pages");

  await row(page, "brochure.pdf").getByRole("link", { name: "brochure.pdf" }).click();
  await ready(page);
  const facts = page.getByTestId("fact-row");
  await expect(facts).toHaveCount(4);
  await expect(facts.filter({ hasText: "$39" })).toContainText("p. 2");
  await expect(page.getByText("0 of 4 reviewed")).toBeVisible();

  await facts.filter({ hasText: "$39" }).getByRole("button", { name: /^Confirm/ }).click();
  await expect(facts.filter({ hasText: "$39" })).toHaveAttribute("data-status", "confirmed");
  await facts.filter({ hasText: "+82" }).getByRole("button", { name: /^Reject/ }).click();
  await expect(facts.filter({ hasText: "+82" })).toHaveAttribute("data-status", "rejected");

  await facts.filter({ hasText: "20% off" }).first().getByRole("button", { name: /^Edit/ }).click();
  await page.getByLabel("Value").fill("25% off");
  await page.keyboard.press("Enter");
  const edited = page.getByTestId("fact-row").filter({ hasText: "25% off" });
  await expect(edited).toHaveAttribute("data-status", "confirmed");
  await expect(edited).toContainText("Edited");
  await expect(page.getByText("3 of 4 reviewed")).toBeVisible();

  // Escape leaves an edit without saving.
  await edited.getByRole("button", { name: /^Edit/ }).click();
  await page.getByLabel("Value").fill("99% off");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("fact-row").filter({ hasText: "25% off" })).toBeVisible();
});

test("the same file is recognised as already in the library", async ({ page }) => {
  await openLibrary(page);
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/notes.docx");
  await waitForStatus(page, "notes.docx", "ready");
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/notes.docx");
  await expect(page.getByTestId("upload-list").locator('[data-state="duplicate"]')).toContainText(
    "Already in your library",
  );
  await expect(page.getByTestId("source-row")).toHaveCount(1);
});

test("a video keeps frames captured in the browser", async ({ page }) => {
  await openLibrary(page);
  await page.getByRole("radio", { name: /Images and video only/ }).check();
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/clip.mp4");
  await waitForStatus(page, "clip.mp4", "ready");
  await row(page, "clip.mp4").getByRole("link").click();
  await ready(page);
  // Five frames plus the video itself.
  await expect(page.getByTestId("asset-list").getByRole("listitem")).toHaveCount(6);
  await expect(page.getByRole("heading", { name: "Facts" })).toHaveCount(0);
});

test("unsupported files are refused before uploading", async ({ page }) => {
  await openLibrary(page);
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.getByTestId("upload-list")).toContainText("This file type is not supported.");
  await expect(page.getByTestId("source-row")).toHaveCount(0);
});

test.describe("web pages", () => {
  test("a page's main text becomes facts", async ({ page }) => {
    await openLibrary(page);
    await page.getByLabel("Page address").fill("http://127.0.0.1:3999/autumn");
    await page.getByRole("button", { name: "Add page" }).click();
    await waitForStatus(page, "Autumn offer", "ready");
    await expect(row(page, "Autumn offer")).toContainText("Web page");
    await row(page, "Autumn offer").getByRole("link").click();
    const price = page.getByTestId("fact-row").filter({ hasText: "Price" });
    await expect(price).toContainText("$25");
    await expect(price).toContainText("In the text");
  });

  test("a private address is refused with a reason", async ({ page }) => {
    await openLibrary(page);
    await page.getByLabel("Page address").fill("http://169.254.169.254/latest/meta-data/");
    await page.getByRole("button", { name: "Add page" }).click();
    await waitForStatus(page, "169.254.169.254", "failed");
    await expect(row(page, "169.254.169.254")).toContainText("is not a public address");
  });
});

test("a reviewer can read the library but not change it", async ({ page, browser }) => {
  await openLibrary(page);
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/deck.pptx");
  await waitForStatus(page, "deck.pptx", "ready");
  const ws = workspaceId(page);

  const reviewerEmail = uniqueEmail("reviewer");
  await page.goto(`/${ws}/settings/members`);
  await ready(page);
  await page.getByLabel("Their email").fill(reviewerEmail);
  await page.getByLabel("Their role").selectOption("reviewer");
  await page.getByRole("button", { name: "Send invite" }).click();
  const link = await page.getByTestId("invite-link").inputValue();

  const context = await browser.newContext();
  const reviewer = await context.newPage();
  await signUp(reviewer, reviewerEmail, new URL(link).pathname);
  await reviewer.getByRole("button", { name: "Join workspace" }).click();
  await expect(reviewer).toHaveURL(`http://localhost:3000/${ws}/dashboard`);
  await reviewer.goto(`/${ws}/library`);
  await expect(reviewer.getByText("Only owners and editors can change the library.")).toBeVisible();
  await expect(reviewer.getByTestId("file-input")).toHaveCount(0);
  await row(reviewer, "deck.pptx").getByRole("link").click();
  await expect(reviewer.getByTestId("fact-row").first()).toBeVisible();
  await expect(reviewer.getByRole("button", { name: /^Confirm/ })).toHaveCount(0);
  await expect(reviewer.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await context.close();
});

test("the library works in Korean", async ({ page }) => {
  await openLibrary(page);
  await page.getByRole("button", { name: "한국어" }).click();
  await expect(page.getByRole("heading", { name: "자료실", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "파일 선택" })).toBeVisible();
  await expect(alerts(page)).toHaveCount(0);
});

test("an upload whose server call fails shows Failed with Retry", async ({ page }) => {
  await openLibrary(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // The upload's server action never arrives, as when the connection drops.
  await page.route(/\/library$/, (route) =>
    route.request().method() === "POST" ? route.abort("internetdisconnected") : route.continue(),
  );
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/photo.png");
  const item = page.getByTestId("upload-list").getByRole("listitem");
  await expect(item).toHaveAttribute("data-state", "failed");
  await expect(item).toContainText("The upload was interrupted. Try again.");
  await expect(item.getByRole("button", { name: "Retry" })).toBeVisible();

  // Once the connection is back, Retry finishes the upload.
  await page.unroute(/\/library$/);
  await item.getByRole("button", { name: "Retry" }).click();
  await expect(item).toHaveAttribute("data-state", "done");
  expect(errors).toEqual([]);
});
