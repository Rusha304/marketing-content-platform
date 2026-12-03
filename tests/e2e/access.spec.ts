import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { addMember, PASSWORD, ready, signIn, signUp, uniqueEmail, workspaceId } from "./helpers";

async function emailOf(page: Page) {
  return ((await page.getByTestId("account-email").first().textContent()) ?? "").trim();
}

async function memberMenu(page: Page, ws: string, email: string, item: string) {
  await page.goto(`/${ws}/settings/members`);
  await ready(page);
  await page.getByRole("button", { name: `More actions for ${email}` }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

test("a suspended reviewer is cut off at their next click, and comes back once reinstated and signed in again", async ({ page, browser }) => {
  test.setTimeout(150_000);
  await signUp(page, uniqueEmail("access-owner"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  const reviewer = await addMember(page, browser, "reviewer");
  const email = await emailOf(reviewer);
  await reviewer.goto(`/${ws}/campaigns`);
  await ready(reviewer);

  await memberMenu(page, ws, email, "Suspend");
  const dialog = page.getByTestId("member-dialog");
  await dialog.getByLabel("Reason (optional, only owners see it)").fill("Contract ended");
  await expect(dialog.getByText("They connected no accounts.")).toBeVisible();
  await dialog.getByRole("button", { name: "Suspend" }).click();
  await expect(page.getByText(`Suspended ${email}`)).toBeVisible();
  const row = page.getByTestId("member-row").filter({ hasText: email });
  await expect(row).toHaveAttribute("data-status", "suspended");
  await expect(row).toContainText("Reason: Contract ended");

  // The reviewer's very next click.
  await reviewer.getByRole("link", { name: "Library", exact: true }).click();
  await expect(reviewer.getByTestId("access-blocked")).toHaveAttribute("data-reason", "suspended");
  await expect(reviewer.getByRole("heading", { name: "Your access is suspended" })).toBeVisible();
  const scan = await new AxeBuilder({ page: reviewer }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(scan.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical").map((violation) => violation.id)).toEqual([]);
  await reviewer.goto(`/${ws}/settings/members`);
  await expect(reviewer.getByTestId("access-blocked")).toBeVisible();

  // The owner sees the attempt in the security log.
  await page.goto(`/${ws}/security`);
  await ready(page);
  await expect(page.locator('[data-kind="member_suspended"]').first()).toBeVisible();

  // Reinstated, they still sign in again to come back.
  await memberMenu(page, ws, email, "Reinstate");
  await expect(page.getByText(`Reinstated ${email}. They sign in again to come back.`)).toBeVisible();
  await reviewer.goto(`/${ws}/dashboard`);
  await expect(reviewer.getByTestId("access-blocked")).toHaveAttribute("data-reason", "session_ended");
  await reviewer.getByRole("button", { name: "Sign in again" }).click();
  await expect(reviewer).toHaveURL(/\/login/);
  await reviewer.getByLabel("Email", { exact: true }).fill(email);
  await reviewer.getByLabel("Password").fill(PASSWORD);
  await reviewer.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(reviewer).toHaveURL(`/${ws}/dashboard`);

  // The activity log tells the story.
  await page.goto(`/${ws}/settings/activity`);
  await ready(page);
  await expect(page.getByText(`suspended ${email}`)).toBeVisible();
  await expect(page.getByText(`reinstated ${email}`)).toBeVisible();
  await reviewer.context().close();
});

test("a session ended from another device is signed out at its next request", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const email = uniqueEmail("sessions");
  await signUp(page, email);
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);

  const phone = await (await browser.newContext({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" })).newPage();
  await signIn(phone, email);
  await expect(phone).toHaveURL(`/${ws}/dashboard`);

  await page.getByRole("link", { name: "Your sessions" }).click();
  await expect(page).toHaveURL("/account/sessions");
  await ready(page);
  const sessions = page.getByTestId("session");
  await expect(sessions).toHaveCount(2);
  await expect(page.locator('[data-testid="session"][data-current="true"]')).toContainText("This device");
  const other = page.locator('[data-testid="session"][data-current="false"]');
  await expect(other).toContainText("Safari on iOS");
  await other.getByRole("button", { name: /End the session on Safari on iOS/ }).click();
  await expect(page.getByText("Session ended")).toBeVisible();
  await expect(sessions).toHaveCount(1);

  await phone.getByRole("link", { name: "Campaigns", exact: true }).click();
  await expect(phone.getByTestId("access-blocked")).toHaveAttribute("data-reason", "session_missing");
  await phone.getByRole("button", { name: "Sign in again" }).click();
  await expect(phone).toHaveURL(/\/login/);

  // Signing out everywhere ends this one too.
  await page.getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(page).toHaveURL(/\/login/);
  await phone.context().close();
});
