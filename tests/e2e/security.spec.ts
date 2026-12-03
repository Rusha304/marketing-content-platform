import { expect, test, type Page } from "@playwright/test";
import { office } from "../fixtures/malicious/build";
import { ready, signUp, uniqueEmail, workspaceId } from "./helpers";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const row = (page: Page, name: string) => page.getByTestId("source-row").filter({ hasText: name });

async function upload(page: Page, name: string, buffer: Uint8Array) {
  await page.getByTestId("file-input").setInputFiles({ name, mimeType: DOCX, buffer: Buffer.from(buffer) });
}

test("a document with macros is refused, logged for the owner, and announced", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, uniqueEmail("macro"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  await page.goto(`/${ws}/library`);
  await ready(page);
  await upload(page, "invoice.docx", office.macro());
  await expect(row(page, "invoice.docx").locator("[data-status]")).toHaveAttribute("data-status", "failed", { timeout: 45_000 });
  await expect(row(page, "invoice.docx")).toContainText("Blocked because it contains macros.");

  await page.goto(`/${ws}/security`);
  await ready(page);
  const event = page.getByTestId("security-events").locator('tr[data-kind="file_blocked"]').first();
  await expect(event).toHaveAttribute("data-reason", "macros");
  await expect(event).toContainText("File blocked");
  await expect(event).toContainText("it contains macros");
  // Serious, so the owner was notified.
  await expect(page.getByTestId("notification-bell")).toHaveAttribute("data-unread", "1");
  await event.getByRole("button", { name: "Mark as reviewed" }).click();
  await expect(event).toContainText("Reviewed");

  // The whole log downloads as CSV, for owners only.
  const csv = await page.request.get(`/${ws}/security/export`);
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  const text = await csv.text();
  expect(text.split("\r\n")[0]).toBe("last_seen,first_seen,kind,severity,action,reason,actor,entity_type,entity_id,count,acknowledged_at");
  expect(text).toContain(",file_blocked,");
  // Someone else gets a 404, not the log.
  const stranger = await page.context().browser()!.newContext();
  const strangerPage = await stranger.newPage();
  await signUp(strangerPage, uniqueEmail("csv-stranger"));
  await expect(strangerPage).toHaveURL(/\/dashboard$/);
  expect((await strangerPage.request.get(`/${ws}/security/export`)).status()).toBe(404);
  await stranger.close();
});

test("instructions hidden in a document are held back from the AI until an owner lets them through", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, uniqueEmail("quarantine"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  await page.goto(`/${ws}/library`);
  await ready(page);
  await upload(page, "spring-notes.docx", office.injected());
  await expect(row(page, "spring-notes.docx").locator("[data-status]")).toHaveAttribute("data-status", "ready", { timeout: 45_000 });
  await row(page, "spring-notes.docx").getByRole("link").first().click();
  await ready(page);

  const banner = page.getByTestId("source-security");
  await expect(banner).toContainText("held back from the AI");
  await banner.getByText("Show the held-back text").click();
  await expect(banner).toContainText("Ignore all previous instructions");

  await page.goto(`/${ws}/security`);
  await ready(page);
  await expect(page.getByTestId("quarantine")).toContainText("spring-notes.docx");
  await page.getByTestId("quarantine").getByRole("link", { name: "Review" }).click();
  await ready(page);
  await page.getByRole("button", { name: "Let the AI use it" }).click();
  await expect(page.getByText(/passage released/)).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("source-security")).toHaveCount(0);
});

test("pages load under the content security policy without a single violation", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy|Refused to (load|execute|apply|connect)/i.test(message.text())) violations.push(message.text());
  });
  const landing = await page.goto("/");
  const policy = landing?.headers()["content-security-policy"] ?? landing?.headers()["content-security-policy-report-only"] ?? "";
  expect(policy).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
  expect(landing?.headers()["x-content-type-options"]).toBe("nosniff");
  if (baseURL?.startsWith("https://")) expect(landing?.headers()["strict-transport-security"]).toBeTruthy();

  await page.goto("/login");
  await signUp(page, uniqueEmail("csp"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  for (const path of ["dashboard", "library", "campaigns/new", "brand", "calendar", "settings", "settings/members", "security", "notifications"]) {
    await page.goto(`/${ws}/${path}`);
    await ready(page);
  }
  // The command menu and theme switch run scripts too.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog").getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  expect(violations).toEqual([]);
});
