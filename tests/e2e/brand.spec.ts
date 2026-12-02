import { expect, test, type Page } from "@playwright/test";
import { DEFAULT_COLORS, DEFAULT_FONTS } from "@/lib/brand/defaults";
import { addMember, ready, serviceClient, signUp, uniqueEmail, workspaceId } from "./helpers";

async function openBrand(page: Page) {
  await signUp(page, uniqueEmail("brand"));
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByRole("link", { name: "Brand" }).click();
  await expect(page).toHaveURL(/\/brand$/);
  await ready(page);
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

  // What the editor's browser actually draws, read back from the canvas.
  const scene = editor.getByTestId("scene");
  await expect(scene).toHaveAttribute("data-ready", "true");
  const drawn = await scene.evaluate(async (element) => {
    await document.fonts.ready;
    const canvas = element.querySelector("canvas") as HTMLCanvasElement;
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    const at = (x: number, y: number) => [...context.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data.slice(0, 3)];
    // Every colour drawn in a box of the canvas, sampled on a grid.
    const colours = (x0: number, y0: number, x1: number, y1: number) => {
      const found: number[][] = [];
      for (let y = y0; y < y1; y += 0.005) for (let x = x0; x < x1; x += 0.005) found.push(at(x, y));
      return found;
    };
    const loaded = (family: string) => [...document.fonts].some((face) => face.family.includes(family) && face.status === "loaded");
    return {
      background: at(0.5, 0.95),
      band: at(0.9, 0.5),
      headline: colours(0.07, 0.24, 0.73, 0.54),
      subhead: colours(0.07, 0.56, 0.71, 0.7),
      logo: colours(0.07, 0.07, 0.31, 0.17),
      fit: JSON.parse(element.getAttribute("data-fit") ?? "{}") as Record<string, { font: string }>,
      headingLoaded: loaded("Black Han Sans"),
      bodyLoaded: loaded("Nanum Myeongjo"),
    };
  });
  const near = (a: number[], b: number[], within = 3) => a.every((value, i) => Math.abs(value - b[i]!) <= within);
  /** True when `colour` is at least 60% of the way from `background` to `target`, in its direction. */
  const blendsTowards = (colour: number[], background: number[], target: number[]) => {
    const shares = colour.map((value, i) => (background[i]! - value) / (background[i]! - target[i]!));
    return Math.min(...shares) >= 0.6 && Math.max(...shares) - Math.min(...shares) <= 0.2;
  };
  expect(near(drawn.background, [253, 246, 227])).toBe(true);
  expect(near(drawn.band, [15, 118, 110])).toBe(true);
  // Text is anti-aliased, so its own colour shows at the core of each stroke.
  expect(drawn.headline.some((colour) => near(colour, [31, 41, 55], 12))).toBe(true);
  // Thin strokes may never reach their full colour on a 1x screen; look for a strong blend towards it.
  expect(drawn.subhead.some((colour) => blendsTowards(colour, [253, 246, 227], [91, 107, 127]))).toBe(true);
  expect(drawn.fit.headline?.font).toContain("Black Han Sans");
  expect(drawn.fit.subhead?.font).toContain("Nanum Myeongjo");
  expect(drawn.headingLoaded && drawn.bodyLoaded).toBe(true);
  // The logo is drawn where the sample puts it: something other than the background is there.
  expect(drawn.logo.filter((colour) => !near(colour, [253, 246, 227], 40)).length).toBeGreaterThan(20);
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

test("a file that is not really an image is refused before uploading", async ({ page }) => {
  await openBrand(page);
  await page.getByTestId("logo-input").setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: Buffer.from("%PDF-1.4 renamed to look like a picture"),
  });
  await expect(page.getByRole("alert").filter({ hasText: "Choose a PNG, JPG or WebP image." })).toBeVisible();
  await expect(page.getByTestId("logo-box")).toHaveAttribute("data-state", "none");
});

test("a failed logo shows its reason, and Retry only when trying again could help", async ({ page }) => {
  await openBrand(page);
  const ws = workspaceId(page);
  const db = serviceClient();
  const failedLogo = async (code: string) => {
    const { data, error } = await db
      .from("sources")
      .insert({
        workspace_id: ws,
        kind: "file",
        role: "asset_only",
        title: `${code}.png`,
        mime: "image/png",
        storage_path: `${ws}/${crypto.randomUUID()}/${code}.png`,
        status: "failed",
        error_code: code,
      })
      .select("id")
      .single();
    if (error) throw error;
    const kit = await db.from("brand_kits").upsert(
      { workspace_id: ws, logo_source_id: data.id, colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS },
      { onConflict: "workspace_id" },
    );
    if (kit.error) throw kit.error;
    return data.id;
  };

  // Refused for what the file is: it is gone, so Retry cannot help.
  await failedLogo("unsupportedType");
  await page.reload();
  await expect(page.getByTestId("logo-box")).toHaveAttribute("data-state", "failed");
  await expect(page.getByText("This file type is not supported.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);

  // Failed for some other reason: Retry queues it again. (The file does not
  // exist, so the job runner may fail it again at once; the queued job is the
  // proof.)
  const logo = await failedLogo("failed");
  await page.reload();
  await expect(page.getByText("Processing failed. Try again later.")).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect
    .poll(async () => (await db.from("jobs").select("id").eq("dedupe_key", `ingest_extract:${logo}`)).data?.length ?? 0)
    .toBe(1);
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

test("saving after the session ended leads to sign-in, not a lost-connection message", async ({ page, context }) => {
  await openBrand(page);
  const brand = page.url();
  await context.clearCookies();
  await page.getByLabel("Primary", { exact: true }).fill("#0f766e");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/login/);

  // The same for the asset library's description editor.
  await signUp(page, uniqueEmail("expired-assets"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  await page.goto(`/${ws}/library`);
  await ready(page);
  await page.getByRole("radio", { name: /Images and video only/ }).check();
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/photo.png");
  await expect(page.getByTestId("source-row").locator("[data-status]")).toHaveAttribute("data-status", "ready", {
    timeout: 45_000,
  });
  await page.goto(`/${ws}/library/assets`);
  await ready(page);
  await page.getByRole("button", { name: "Edit description" }).click();
  await page.getByLabel("Description").fill("After expiry");
  await context.clearCookies();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/login/);
  expect(brand).toContain("/brand");
});

test("the brand page works in Korean", async ({ page }) => {
  await openBrand(page);
  await page.getByRole("button", { name: "한국어" }).click();
  await expect(page.getByRole("heading", { name: "브랜드", level: 1 })).toBeVisible();
  await expect(page.getByLabel("제목", { exact: true })).toBeVisible();
  await expect(page.getByTestId("scene")).toHaveAttribute("aria-label", /가을 세일 오늘 시작/);
});
