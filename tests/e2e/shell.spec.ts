import { expect, test } from "@playwright/test";
import { ready, signUp, uniqueEmail, workspaceId } from "./helpers";

test("the landing page works on a 320 px phone without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a chosen theme is in the first response, so the page never flashes the wrong colours", async ({ page, baseURL }) => {
  const host = new URL(baseURL ?? "").hostname;
  await page.context().addCookies([{ name: "theme", value: "dark", domain: host, path: "/" }]);
  const html = await (await page.request.get("/login")).text();
  expect(html).toMatch(/<html[^>]*data-theme="dark"/);
  expect(html).toMatch(/<html[^>]*class="[^"]*\bdark\b/);
  // Following the device needs no script: the server marks it and CSS does the rest.
  await page.context().clearCookies();
  const system = await (await page.request.get("/login")).text();
  expect(system).toMatch(/<html[^>]*data-theme="system"/);
  expect(system).not.toMatch(/<html[^>]*class="[^"]*\bdark\b/);
});

test("the command menu opens from the keyboard, goes places and switches the theme", async ({ page }) => {
  await signUp(page, uniqueEmail("palette"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  await ready(page);

  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("combobox")).toBeFocused();
  await page.keyboard.type("Library");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`/${ws}/library`);
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "Jump to…" }).click();
  await expect(dialog.getByRole("combobox")).toBeFocused();
  await page.keyboard.type("Dark theme");
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
});

test("the sidebar collapses to icons and stays that way, and its links show where you are", async ({ page }) => {
  await signUp(page, uniqueEmail("sidebar"));
  await expect(page).toHaveURL(/\/dashboard$/);
  await ready(page);
  const nav = page.locator('[data-slot="sidebar"]').first();
  await expect(nav.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Show or hide the sidebar" }).first().click();
  await expect(nav).toHaveAttribute("data-state", "collapsed");
  await page.reload();
  await expect(nav).toHaveAttribute("data-state", "collapsed");
  // Labels stay as names for the icon-only links.
  await nav.getByRole("link", { name: "Campaigns" }).click();
  await expect(page).toHaveURL(/\/campaigns$/);
  await expect(nav.getByRole("link", { name: "Campaigns" })).toHaveAttribute("aria-current", "page");
});
