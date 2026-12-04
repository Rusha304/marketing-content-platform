import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Saves every tile of the design gallery as .gallery-shots/<testid>.png.
 *
 * Start a server in mock mode on localhost, with its own build folder so it
 * can run beside the usual one on port 3000, and make the sample photos:
 *
 *   scripts/gallery-photos.sh
 *   AI_MOCK=1 CHANNELS_MOCK=1 APP_URL=http://localhost:3100 NEXT_DIST_DIR=.next-gallery pnpm exec next dev -p 3100
 *
 * then shoot everything, or narrow it with the gallery's query string:
 *
 *   pnpm exec playwright test -c playwright.visual.config.ts
 *   GALLERY_FILTER="template=announcement&lang=ko" pnpm exec playwright test -c playwright.visual.config.ts
 */
const SHOTS = path.join(process.cwd(), ".gallery-shots");

test("screenshots every gallery tile", async ({ page }) => {
  const filter = (process.env.GALLERY_FILTER ?? "").replace(/^\?/, "");
  const response = await page.goto(`/dev/gallery${filter ? `?${filter}` : ""}`);
  expect(response?.status(), "the gallery needs AI_MOCK=1 and a localhost APP_URL").toBe(200);

  const gallery = page.getByTestId("gallery");
  // A photo that fails to load draws nothing and raises no error, so check they all arrived.
  const wanted = await gallery.getAttribute("data-photos-wanted");
  await expect(gallery, "run scripts/gallery-photos.sh to add the sample photos").toHaveAttribute("data-photos-loaded", wanted ?? "0");

  const tiles = page.locator('[data-testid^="tile-"]');
  const count = await tiles.count();
  expect(count, "no tiles match GALLERY_FILTER").toBeGreaterThan(0);

  await mkdir(SHOTS, { recursive: true });
  for (let index = 0; index < count; index++) {
    const tile = tiles.nth(index);
    const id = await tile.getAttribute("data-testid");
    await tile.scrollIntoViewIfNeeded();
    await expect(tile).toHaveAttribute("data-ready", "true");
    await tile.screenshot({ path: path.join(SHOTS, `${id}.png`) });
  }
});
