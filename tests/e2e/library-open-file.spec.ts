import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ready, signUp, uniqueEmail } from "./helpers";

/** Where Supabase serves files from, when the local settings say. */
function storageOrigin() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  return url ? new URL(url).origin : null;
}

const isSignedFile = (url: string) => new URL(url).pathname.startsWith("/storage/v1/object/sign/sources/");

test("a member opens the uploaded PDF; someone outside the workspace gets a 404", async ({ page, browser, baseURL }) => {
  // Reading the PDF alone can take most of the default 30 seconds.
  test.setTimeout(90_000);
  await signUp(page, uniqueEmail("open-file"));
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByRole("link", { name: "Library" }).click();
  await expect(page).toHaveURL(/\/library$/);
  await ready(page);

  await page.getByTestId("file-input").setInputFiles("tests/fixtures/brochure.pdf");
  const row = page.getByTestId("source-row").filter({ hasText: "brochure.pdf" });
  await expect(row.locator("[data-status]")).toHaveAttribute("data-status", "ready", { timeout: 45_000 });
  await row.getByRole("link", { name: "brochure.pdf" }).click();
  await ready(page);

  const open = page.getByRole("link", { name: "Open file" });
  await expect(open).toHaveAttribute("target", "_blank");
  await expect(open).toHaveAttribute("rel", "noopener noreferrer");
  const href = await open.getAttribute("href");
  expect(href).toMatch(/^\/[0-9a-f-]{36}\/library\/[0-9a-f-]{36}\/file$/);

  // The route answers with a short-lived storage link, not the file itself.
  const redirect = await page.request.get(href!, { maxRedirects: 0 });
  expect(redirect.status()).toBe(302);
  const location = redirect.headers()["location"]!;
  expect(isSignedFile(location)).toBe(true);
  expect(new URL(location).origin).not.toBe(new URL(baseURL!).origin);
  const origin = storageOrigin();
  if (origin) expect(new URL(location).origin).toBe(origin);
  expect(new URL(location).searchParams.has("download")).toBe(false);

  // Clicking opens it in a new tab. Headless Chromium may hand a PDF to a
  // download rather than a viewer, so the response is what is checked.
  const fileResponse = page.context().waitForEvent("response", (response) => isSignedFile(response.url()));
  const [popup] = await Promise.all([page.waitForEvent("popup"), open.click()]);
  const response = await fileResponse;
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/pdf");
  if (origin) expect(new URL(response.url()).origin).toBe(origin);
  await popup.close();

  const context = await browser.newContext();
  const outsider = await context.newPage();
  await signUp(outsider, uniqueEmail("outsider"));
  await expect(outsider).toHaveURL(/\/dashboard$/);
  expect((await outsider.request.get(href!, { maxRedirects: 0 })).status()).toBe(404);
  await context.close();
});
