import { expect, test, type Browser, type Page } from "@playwright/test";
import { ready, signUp, uniqueEmail, workspaceId } from "./helpers";

async function openBrand(page: Page) {
  await signUp(page, uniqueEmail("brand"));
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByRole("link", { name: "Brand" }).click();
  await expect(page).toHaveURL(/\/brand$/);
  await ready(page);
}

/** Invites a new person with `role` and returns their signed-in page. */
async function addMember(page: Page, browser: Browser, role: "editor" | "reviewer") {
  const ws = workspaceId(page);
  const email = uniqueEmail(role);
  await page.goto(`/${ws}/settings/members`);
  await ready(page);
  await page.getByLabel("Their email").fill(email);
  await page.getByLabel("Their role").selectOption(role);
  await page.getByRole("button", { name: "Send invite" }).click();
  const link = await page.getByTestId("invite-link").inputValue();
  const member = await (await browser.newContext()).newPage();
  await signUp(member, email, new URL(link).pathname);
  await member.getByRole("button", { name: "Join workspace" }).click();
  await expect(member).toHaveURL(`http://localhost:3000/${ws}/dashboard`);
  return member;
}

async function uploadLogo(page: Page) {
  await page.getByTestId("logo-input").setInputFiles("tests/fixtures/photo.png");
  await expect(page.getByTestId("logo-image")).toBeVisible({ timeout: 45_000 });
}

test("an owner's brand kit is what every member sees, and it styles the sample design", async ({ page, browser }) => {
  await openBrand(page);
  await expect(page.getByTestId("kit-not-saved")).toBeVisible();
  await uploadLogo(page);

  await page.getByLabel("Background", { exact: true }).fill("#fdf6e3");
  await page.getByLabel("Text", { exact: true }).fill("#1f2937");
  await page.getByLabel("Primary", { exact: true }).fill("#0F766E");
  await page.getByLabel("Accent", { exact: true }).fill("#b45309");
  await page.getByLabel("Headings").selectOption("black-han-sans");
  await page.getByLabel("Body text").selectOption("nanum-myeongjo");
  await page.getByLabel("How should posts sound?").fill("Warm and plain. 친근하게.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Brand kit saved")).toBeVisible();
  // Saving leaves the form as it was, ready to save again unchanged.
  await expect(page.getByLabel("Headings")).toHaveValue("black-han-sans");
  await expect(page.getByLabel("Body text")).toHaveValue("nanum-myeongjo");
  await expect(page.getByLabel("Primary", { exact: true })).toHaveValue("#0f766e");

  const editor = await addMember(page, browser, "editor");
  await editor.goto(`/${workspaceId(page)}/brand`);
  await ready(editor);
  await expect(editor.getByText("Only owners can change the brand kit.")).toBeVisible();
  await expect(editor.getByRole("button", { name: "Save" })).toHaveCount(0);
  await expect(editor.getByLabel("Headings")).toBeDisabled();
  await expect(editor.getByRole("button", { name: /logo/i })).toHaveCount(0);
  await expect(editor.getByLabel("How should posts sound?")).toHaveValue("Warm and plain. 친근하게.");

  // What the editor's browser actually draws.
  const scene = editor.getByTestId("scene");
  await expect(scene).toHaveCSS("background-color", "rgb(253, 246, 227)");
  await expect(scene.locator('[data-layer="headline"]')).toHaveCSS("color", "rgb(31, 41, 55)");
  await expect(scene.locator('[data-layer="band"]')).toHaveCSS("background-color", "rgb(15, 118, 110)");
  await expect(scene.locator('[data-layer="subhead"]')).toHaveCSS("color", "rgb(91, 107, 127)");
  const fonts = await editor.evaluate(async () => {
    await document.fonts.ready;
    const style = (layer: string) => getComputedStyle(document.querySelector(`[data-layer="${layer}"]`) as HTMLElement);
    const loaded = (family: string) =>
      [...document.fonts].some((face) => face.family.includes(family) && face.status === "loaded");
    return {
      heading: style("headline").fontFamily,
      body: style("subhead").fontFamily,
      headingLoaded: loaded("Black Han Sans"),
      bodyLoaded: loaded("Nanum Myeongjo"),
    };
  });
  expect(fonts).toEqual({
    heading: expect.stringContaining("Black Han Sans"),
    body: expect.stringContaining("Nanum Myeongjo"),
    headingLoaded: true,
    bodyLoaded: true,
  });
  const logo = scene.locator('[data-layer="logo"]');
  await expect(logo).toBeVisible();
  expect(await logo.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBeGreaterThan(0);
  await editor.context().close();
});

test("an editor cannot delete the file the logo uses", async ({ page, browser }) => {
  await openBrand(page);
  await uploadLogo(page);
  const editor = await addMember(page, browser, "editor");
  await editor.goto(`/${workspaceId(page)}/library`);
  await ready(editor);
  await editor.getByTestId("source-row").filter({ hasText: "photo.png" }).getByRole("link").click();
  await ready(editor);
  editor.once("dialog", (dialog) => dialog.accept());
  await editor.getByRole("button", { name: "Delete" }).click();
  await expect(editor.getByText("This file is the brand logo. Only an owner can delete it.")).toBeVisible();
  await editor.context().close();

  // The owner still has the logo, and can remove it from the kit.
  await page.goto(`/${workspaceId(page)}/brand`);
  await ready(page);
  await expect(page.getByTestId("logo-image")).toBeVisible();
  await page.getByRole("button", { name: "Remove logo" }).click();
  await expect(page.getByText("No logo yet.")).toBeVisible();
});

test("a file that is not really an image shows as a failed logo, with the reason and Retry", async ({ page }) => {
  await openBrand(page);
  await page.getByTestId("logo-input").setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: Buffer.from("<html>not an image</html>"),
  });
  await expect(page.getByTestId("logo-box")).toHaveAttribute("data-state", "failed", { timeout: 45_000 });
  await expect(page.getByText("This file could not be used as the logo.")).toBeVisible();
  await expect(page.getByText("This file type is not supported.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.getByTestId("scene").locator('[data-layer="logo"]')).toHaveCount(0);
});

test("the asset library finds assets by description, and keeps the ones people write", async ({ page }) => {
  await signUp(page, uniqueEmail("assets"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  await page.goto(`/${ws}/library`);
  await ready(page);
  await page.getByRole("radio", { name: /Images and video only/ }).check();
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/photo.png");
  await expect(page.getByTestId("source-row").locator("[data-status]")).toHaveAttribute("data-status", "ready", {
    timeout: 45_000,
  });

  await page.getByRole("link", { name: "Assets" }).click();
  await ready(page);
  const cards = page.getByTestId("asset-card");
  await expect(cards).toHaveCount(1);
  await expect(page.getByTestId("assets-showing")).toHaveText("Showing 1–1 of 1");

  // A save that never reaches the server keeps what was typed.
  await cards.getByRole("button", { name: "Edit description" }).click();
  await page.getByLabel("Description").fill("가을 세일 배너, red with white type");
  await page.route(/\/library\/assets/, (route) =>
    route.request().method() === "POST" ? route.abort("internetdisconnected") : route.continue(),
  );
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByLabel("Description")).toHaveValue("가을 세일 배너, red with white type");
  await page.unroute(/\/library\/assets/);

  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Description saved")).toBeVisible();
  await expect(cards.getByTestId("asset-description")).toHaveText("가을 세일 배너, red with white type");
  await expect(cards).toContainText("Described by hand");
  // Focus returns to the card's button, not the top of the page.
  await expect(cards.getByRole("button", { name: "Edit description" })).toBeFocused();

  const search = async (text: string) => {
    await page.getByLabel("Search assets").fill(text);
    await page.getByRole("button", { name: "Search" }).click();
    await ready(page);
  };
  await search("가을");
  await expect(cards).toHaveCount(1);
  await search("RED WITH");
  await expect(cards).toHaveCount(1);
  await search("photo.png");
  await expect(cards).toHaveCount(1);
  // Search text is plain text, never a pattern or filter syntax.
  for (const text of ["%", "_", "a,b)", "or(id.neq.0)"]) {
    await search(text);
    await expect(cards).toHaveCount(0);
    await expect(page.getByTestId("assets-empty")).toContainText("Nothing matches");
  }
  const clear = async () => {
    await page.getByRole("link", { name: "Clear" }).click();
    await expect(page).toHaveURL(/\/library\/assets$/);
    await expect(page.getByLabel("Search assets")).toHaveValue("");
  };
  await clear();
  await page.getByLabel("Type").selectOption("video");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByTestId("assets-empty")).toHaveText("No videos match.");
  await clear();

  // An image can become the logo from here.
  await cards.getByRole("button", { name: "Use as logo" }).click();
  await expect(cards).toContainText("Brand logo");
  await page.getByRole("link", { name: "Brand" }).click();
  await ready(page);
  await expect(page.getByTestId("logo-image")).toBeVisible();
});

test("the brand page works in Korean", async ({ page }) => {
  await openBrand(page);
  await page.getByRole("button", { name: "한국어" }).click();
  await expect(page.getByRole("heading", { name: "브랜드", level: 1 })).toBeVisible();
  await expect(page.getByLabel("제목", { exact: true })).toBeVisible();
  await expect(page.getByTestId("scene")).toHaveAttribute("aria-label", /가을 세일 오늘 시작/);
});
