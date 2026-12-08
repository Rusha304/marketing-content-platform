import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { unzipSync } from "fflate";
import { IMAGE_SIZES, type ImageRatio } from "@/lib/channels/specs";
import { addMember, confirmAgreedFacts, ready, signUp, uniqueEmail, workspaceId } from "./helpers";

/** Signs up, adds notes.docx as a fact source and writes a campaign in mock mode. */
async function campaign(page: Page, languages: ("English" | "Korean")[] = ["English"]) {
  await signUp(page, uniqueEmail("design"));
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
  if (!languages.includes("English")) await page.getByRole("checkbox", { name: "English" }).uncheck();
  if (languages.includes("Korean")) await page.getByRole("checkbox", { name: "Korean" }).check();
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Posts written", { exact: true })).toBeVisible({ timeout: 60_000 });
  await ready(page);
  return ws;
}

/** Opens the graphic of the post for `channel` in `language`. */
async function openGraphic(page: Page, channel: string, language = "en") {
  await page
    .locator(`[data-testid="post-card"][data-channel="${channel}"][data-language="${language}"]`)
    .getByRole("link", { name: /graphic|그래픽/i })
    .click();
  await expect(page).toHaveURL(/\/posts\/[0-9a-f-]{36}\/design$/);
  await expect(page.getByTestId("design-canvas")).toBeVisible({ timeout: 20_000 });
}

/** A JPEG's pixel size, from its frame header. */
function jpegSize(bytes: Uint8Array): { width: number; height: number } {
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = bytes[i + 1]!;
    const length = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: (bytes[i + 5]! << 8) | bytes[i + 6]!, width: (bytes[i + 7]! << 8) | bytes[i + 8]! };
    }
    i += 2 + length;
  }
  throw new Error("Not a JPEG");
}

async function downloadFrom(page: Page, item: string) {
  await page.getByRole("button", { name: "Download" }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: item }).click()]);
  const path = await file.path();
  return { name: file.suggestedFilename(), bytes: new Uint8Array(await readFile(path)) };
}

const RATIO_NAMES: Record<ImageRatio, string> = {
  "1:1": "Square 1:1",
  "4:5": "Portrait 4:5",
  "1.91:1": "Landscape 1.91:1",
  "9:16": "Story 9:16",
};

test("every size downloads at the pixel size the channels expect", async ({ page }) => {
  test.setTimeout(120_000);
  await campaign(page);
  await openGraphic(page, "facebook");
  for (const ratio of Object.keys(IMAGE_SIZES) as ImageRatio[]) {
    const file = await downloadFrom(page, `Download ${RATIO_NAMES[ratio]}`);
    expect(file.name).toMatch(new RegExp(`${ratio.replace(":", "x").replace(".", "\\.")}\\.jpg$`));
    expect(jpegSize(file.bytes), ratio).toEqual(IMAGE_SIZES[ratio]);
  }
});

test("a carousel exports one image per slide, in every size", async ({ page }) => {
  test.setTimeout(120_000);
  await campaign(page);
  await openGraphic(page, "instagram");
  const slides = await page.getByTestId("slides").getByRole("button").count();
  expect(slides).toBeGreaterThanOrEqual(2);
  const zip = await downloadFrom(page, "Download all sizes (zip)");
  expect(zip.name).toMatch(/\.zip$/);
  const files = unzipSync(zip.bytes);
  const names = Object.keys(files).sort();
  expect(names).toHaveLength(slides * 4);
  for (let slide = 1; slide <= slides; slide++) {
    for (const ratio of Object.keys(IMAGE_SIZES) as ImageRatio[]) {
      const name = names.find((entry) => entry.endsWith(`-${slide}-${ratio.replace(":", "x")}.jpg`));
      expect(name, `slide ${slide} at ${ratio}`).toBeDefined();
      expect(jpegSize(files[name!]!)).toEqual(IMAGE_SIZES[ratio]);
    }
  }
});

test("Korean text is drawn in the Korean font and fits its box, shrinking and then cutting short when it must", async ({ page }) => {
  test.setTimeout(120_000);
  await campaign(page, ["Korean"]);
  await openGraphic(page, "facebook", "ko");
  const canvas = page.getByTestId("design-canvas");

  /** Measures each fitted line in the page, with the font the canvas used, against its box. */
  const check = () =>
    page.evaluate(async () => {
      const element = document.querySelector('[data-testid="design-canvas"]');
      const fit = JSON.parse(element?.getAttribute("data-fit") ?? "{}") as Record<
        string,
        { lines: string[]; font: string; boxWidth: number; boxHeight: number; height: number; truncated: boolean }
      >;
      const context = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
      const result: Record<string, { fits: boolean; korean: boolean; loaded: boolean; truncated: boolean }> = {};
      for (const [id, text] of Object.entries(fit)) {
        await document.fonts.load(text.font, text.lines.join(""));
        context.font = text.font;
        const widest = Math.max(0, ...text.lines.map((line) => context.measureText(line).width));
        result[id] = {
          fits: widest <= text.boxWidth + 0.5 && text.height <= text.boxHeight + 0.5,
          korean: /[가-힣]/.test(text.lines.join("")),
          loaded: document.fonts.check(text.font, "가"),
          truncated: text.truncated,
        };
      }
      return result;
    });

  await expect(canvas).toBeVisible();
  await expect.poll(async () => Object.keys(await check()).length).toBeGreaterThan(0);
  const first = await check();
  // Every text layer fits its box, drawn in a face that has Hangul loaded; the mock writes Korean in most of them.
  for (const [id, layer] of Object.entries(first)) expect(layer, id).toMatchObject({ fits: true, loaded: true });
  expect(Object.values(first).some((layer) => layer.korean)).toBe(true);

  // A headline far too long for its box shrinks, then is cut short with a warning, still inside the box.
  await page.getByTestId("layer-list").getByRole("button", { name: "Headline", exact: true }).click();
  const field = page.getByTestId("properties").getByRole("textbox", { name: "Text" });
  await field.fill("가을 세일이 오늘 시작됩니다 ".repeat(20).trim());
  await field.blur();
  await expect(page.getByTestId("fit-warning")).toBeVisible();
  await expect.poll(async () => (await check()).headline?.truncated).toBe(true);
  expect((await check()).headline).toMatchObject({ fits: true, korean: true, loaded: true });
});

test("undo and redo step through changes, and a saved graphic stays saved", async ({ page }) => {
  test.setTimeout(120_000);
  const ws = await campaign(page);
  await openGraphic(page, "facebook");
  const state = page.getByTestId("save-state");
  await expect(state).toHaveText("Saved");

  await page.getByTestId("layer-list").getByRole("button", { name: "Headline", exact: true }).click();
  const swatch = (name: string) => page.getByTestId("properties").getByRole("button", { name, exact: true });
  const before = await page.getByTestId("properties").getByRole("button", { pressed: true }).getAttribute("aria-label");
  await swatch("Accent").click();
  await expect(swatch("Accent")).toHaveAttribute("aria-pressed", "true");
  await expect(state).toHaveText("Unsaved changes");

  // A second change: move the headline with the keyboard (picking it in the list puts focus on the canvas).
  await page.getByTestId("layer-list").getByRole("button", { name: "Headline", exact: true }).click();
  await page.keyboard.press("ArrowDown");
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(state).toHaveText("Saved");
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  if (before) await expect(swatch(before)).toHaveAttribute("aria-pressed", "true");
  await expect(swatch("Accent")).toHaveAttribute("aria-pressed", "false");

  await page.getByRole("button", { name: "Redo" }).click();
  await expect(swatch("Accent")).toHaveAttribute("aria-pressed", "true");
  await expect(state).toHaveText("Unsaved changes");
  // Keyboard shortcuts do the same, from the canvas.
  await page.getByTestId("layer-list").getByRole("button", { name: "Headline", exact: true }).click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(swatch("Accent")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(swatch("Accent")).toHaveAttribute("aria-pressed", "true");

  await page.getByTestId("layer-list").getByRole("button", { name: "Headline", exact: true }).click();
  await expect(swatch("Accent")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("save-design").click();
  await expect(state).toHaveText("Saved");
  await page.reload();
  await ready(page);
  await page.getByTestId("layer-list").getByRole("button", { name: "Headline", exact: true }).click();
  await expect(swatch("Accent")).toHaveAttribute("aria-pressed", "true");
  expect(ws).toBeTruthy();
});

test("text typed into a graphic is checked like the post's copy, and reviewers only view and download", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const ws = await campaign(page);
  const campaignUrl = page.url();
  await openGraphic(page, "facebook");
  await page.getByTestId("layer-list").getByRole("button", { name: "Headline", exact: true }).click();
  const field = page.getByTestId("properties").getByRole("textbox", { name: "Text" });
  await field.fill("Now only $45");
  await field.blur();
  await page.getByTestId("save-design").click();
  await expect(page.getByTestId("save-state")).toHaveText("Saved");

  await page.goto(campaignUrl);
  await ready(page);
  const card = page.locator('[data-testid="post-card"][data-channel="facebook"][data-language="en"]');
  await expect(card.locator('[data-testid="flag"][data-kind="unverified_claim"]')).toContainText("$45", { timeout: 30_000 });

  const reviewer = await addMember(page, browser, "reviewer");
  await reviewer.goto(campaignUrl);
  await ready(reviewer);
  await reviewer
    .locator('[data-testid="post-card"][data-channel="facebook"][data-language="en"]')
    .getByRole("link", { name: "View graphic" })
    .click();
  await expect(reviewer.getByText("You can view and download this graphic.")).toBeVisible();
  await expect(reviewer.getByTestId("save-design")).toHaveCount(0);
  await expect(reviewer.getByRole("button", { name: "Download" })).toBeVisible();
  expect(ws).toBeTruthy();
  await reviewer.context().close();
});

test("layers resize from the keyboard, and typing on the canvas edits text without moving it", async ({ page }) => {
  test.setTimeout(120_000);
  await campaign(page);
  await openGraphic(page, "facebook");
  await page.getByTestId("layer-list").getByRole("button", { name: "Headline", exact: true }).click();
  const width = page.getByTestId("properties").getByRole("spinbutton", { name: "Width" });
  const left = page.getByTestId("properties").getByRole("spinbutton", { name: "Left" });
  const before = Number(await width.inputValue());
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(async () => Number(await width.inputValue())).toBeGreaterThan(before);
  await page.keyboard.press("Alt+ArrowLeft");
  await expect.poll(async () => Number(await width.inputValue())).toBe(before);

  // Typing exact numbers places the layer too.
  await width.fill("50");
  await width.press("Enter");
  await expect.poll(async () => Number(await width.inputValue())).toBe(50);
  await expect(width).toBeFocused();

  // Double-click the headline on the canvas and type: arrow keys move the caret, not the layer.
  const x = Number(await left.inputValue());
  const y = Number(await page.getByTestId("properties").getByRole("spinbutton", { name: "Top" }).inputValue());
  // The layer list is long enough that focusing Width scrolls the canvas up under the header.
  await page.getByTestId("design-canvas").scrollIntoViewIfNeeded();
  const box = (await page.getByTestId("design-canvas").boundingBox())!;
  await page.mouse.dblclick(box.x + box.width * (x / 100 + 0.02), box.y + box.height * (y / 100 + 0.02));
  const inline = page.getByTestId("inline-text");
  await expect(inline).toBeFocused();
  // The text starts selected: right arrow goes to its end, left arrow back one.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("!");
  await page.keyboard.press("Enter");
  await expect(inline).toHaveCount(0);
  await expect(left).toHaveValue(String(x));
  await expect(page.getByTestId("properties").getByRole("textbox", { name: "Text" })).toHaveValue(/!.$/);
});

/** The colour at a point of the editor's canvas, as fractions of its size. */
async function canvasPixel(page: Page, x: number, y: number) {
  return page.getByTestId("design-canvas").evaluate(
    (element, at) => {
      const canvas = element.querySelector("canvas") as HTMLCanvasElement;
      const context = canvas.getContext("2d") as CanvasRenderingContext2D;
      return [...context.getImageData(Math.floor(at.x * canvas.width), Math.floor(at.y * canvas.height), 1, 1).data.slice(0, 3)];
    },
    { x, y },
  );
}
const distance = (a: number[], b: number[]) => Math.hypot(...a.map((value, i) => value - b[i]!));

test("clearing a text field keeps the layer, and it can follow the post again", async ({ page }) => {
  test.setTimeout(120_000);
  await campaign(page);
  await openGraphic(page, "facebook");
  const list = page.getByTestId("layer-list");
  await list.getByRole("button", { name: "Headline", exact: true }).click();
  const field = page.getByTestId("properties").getByRole("textbox", { name: "Text" });
  const original = await field.inputValue();
  await field.press("ControlOrMeta+a");
  await field.press("Backspace");
  // Still there to type into, though the headline is gone from the graphic for now.
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");
  await page.keyboard.type("Fresh bread");
  await expect(field).toHaveValue("Fresh bread");
  await field.press("ControlOrMeta+a");
  await field.press("Backspace");
  await field.blur();
  await expect(list.getByRole("button", { name: "Headline", exact: true })).toBeVisible();
  await page.getByTestId("properties").getByRole("button", { name: "Use the post's words" }).click();
  await expect(field).toHaveValue(original);
  // One run of typing is one undo step.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(field).toHaveValue("");
});

test("a photo from the asset library can be swapped in, saved and exported", async ({ page }) => {
  test.setTimeout(150_000);
  const ws = await campaign(page);
  const campaignUrl = page.url();
  await page.goto(`/${ws}/library`);
  await ready(page);
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/photo.jpg");
  await expect(page.getByTestId("source-row").filter({ hasText: "photo.jpg" }).locator("[data-status]")).toHaveAttribute("data-status", "ready", {
    timeout: 45_000,
  });
  await page.goto(campaignUrl);
  await ready(page);
  await openGraphic(page, "facebook");
  await page.getByLabel("Template").selectOption("photo-overlay");
  await page.getByTestId("layer-list").getByRole("button", { name: "Photo", exact: true }).click();
  // No photo yet: the photo's place is a field of colour (which colour depends
  // on the art director's choices). Choosing a photo puts the photo there,
  // under the design's colour wash, so the change is clear but not total.
  await expect(page.getByTestId("design-canvas")).toBeVisible();
  // Read once the drawing has settled: the same colour twice in a row.
  let field = await canvasPixel(page, 0.97, 0.5);
  for (let tries = 0; tries < 20; tries++) {
    await page.waitForTimeout(250);
    const again = await canvasPixel(page, 0.97, 0.5);
    if (distance(again, field) < 1) break;
    field = again;
  }

  await page.getByTestId("properties").getByRole("button", { name: "Change photo" }).click();
  await page.getByTestId("photo-choices").getByRole("button").first().click();
  await expect.poll(async () => distance(await canvasPixel(page, 0.97, 0.5), field)).toBeGreaterThan(20);
  await page.getByTestId("save-design").click();
  await expect(page.getByTestId("save-state")).toHaveText("Saved");

  await page.reload();
  await ready(page);
  await expect(page.getByTestId("design-canvas")).toBeVisible();
  await expect.poll(async () => distance(await canvasPixel(page, 0.97, 0.5), field)).toBeGreaterThan(20);
  const file = await downloadFrom(page, `Download ${RATIO_NAMES["1:1"]}`);
  expect(jpegSize(file.bytes)).toEqual(IMAGE_SIZES["1:1"]);
});

test("layers move and resize with the mouse, and undo puts them back", async ({ page }) => {
  test.setTimeout(120_000);
  await campaign(page);
  await openGraphic(page, "facebook");
  await page.getByTestId("layer-list").getByRole("button", { name: "Headline", exact: true }).click();
  const field = (name: string) => page.getByTestId("properties").getByRole("spinbutton", { name });
  const read = async () => ({
    x: Number(await field("Left").inputValue()),
    y: Number(await field("Top").inputValue()),
    width: Number(await field("Width").inputValue()),
    height: Number(await field("Height").inputValue()),
  });
  const start = await read();
  const box = (await page.getByTestId("design-canvas").boundingBox())!;
  const at = (fx: number, fy: number) => ({ x: box.x + (box.width * fx) / 100, y: box.y + (box.height * fy) / 100 });

  // Drag the headline right and down.
  const grab = at(start.x + 2, start.y + 2);
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 30, grab.y + 20, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await read()).x).toBeGreaterThan(start.x);
  const moved = await read();
  expect(moved.width).toBe(start.width);

  // Pull the bottom-right handle in.
  const corner = at(moved.x + moved.width, moved.y + moved.height);
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x - 40, corner.y - 10, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await read()).width).toBeLessThan(moved.width);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(read).toEqual(moved);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(read).toEqual(start);
});
