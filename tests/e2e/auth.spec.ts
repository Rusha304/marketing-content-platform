import { expect, test } from "@playwright/test";
import {
  alerts,
  emailLink,
  emailsTo,
  ready,
  signIn,
  signOut,
  signUp,
  uniqueEmail,
} from "./helpers";

test("sign up creates a first workspace, and sign out and back in returns to it", async ({
  page,
}) => {
  const email = uniqueEmail("owner");
  await signUp(page, email);

  await expect(page).toHaveURL(/\/[0-9a-f-]{36}\/dashboard$/);
  await expect(page.getByRole("heading", { name: "Welcome to My workspace" })).toBeVisible();
  await expect(page.getByText("Your role: Owner")).toBeVisible();
  const dashboard = page.url();

  await signOut(page);
  await page.goto(dashboard);
  await expect(page).toHaveURL(/\/login\?next=/);

  await signIn(page, email);
  await expect(page).toHaveURL(dashboard);
});

test("a magic link signs in from the email", async ({ page }) => {
  const email = uniqueEmail("magic");
  await signUp(page, email);
  await expect(page).toHaveURL(/\/dashboard$/);
  await signOut(page);
  await ready(page);

  await page.getByLabel("Or get a sign-in link by email").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByRole("status")).toContainText(`sent a sign-in link to ${email}`);

  await page.goto(await emailLink(email));
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId("account-email")).toHaveText(email);
});

test("the magic-link form answers the same for known and unknown addresses", async ({
  page,
}) => {
  const known = uniqueEmail("known");
  await signUp(page, known);
  await expect(page).toHaveURL(/\/dashboard$/);
  await signOut(page);
  const unknown = uniqueEmail("nobody");

  for (const email of [known, unknown]) {
    await page.goto("/login");
    await ready(page);
    // Twice in quick succession: a per-address limit applies only to real
    // accounts, so it must not change the reply either.
    for (let attempt = 0; attempt < 2; attempt++) {
      await page.getByLabel("Or get a sign-in link by email").fill(email);
      // Check this attempt's own reply: the message from the first attempt
      // stays on screen, so the page alone cannot show a changed answer.
      const reply = page.waitForResponse(
        (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/login",
      );
      await page.getByRole("button", { name: "Email me a sign-in link" }).click();
      const body = await (await reply).text();
      expect(body).toContain('"sent":"magicLink"');
      expect(body).not.toMatch(/"error":"\w+"/);
      await expect(page.getByRole("main").getByRole("status")).toHaveText(
        `Check your inbox. We sent a sign-in link to ${email}.`,
      );
    }
  }

  // The action waits for Supabase, so any email would already be in Mailpit.
  expect(await emailsTo(unknown)).toEqual([]);
});

test("wrong password and an invalid link show clear errors", async ({ page }) => {
  await page.goto("/login");
  await ready(page);
  await page.getByLabel("Email", { exact: true }).fill(uniqueEmail("wrong"));
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(alerts(page)).toHaveText("That email and password do not match.");
  await expect(page.getByLabel("Email", { exact: true })).not.toHaveValue("");

  await page.goto("/auth/confirm?token_hash=pkce_bogus&type=email");
  await expect(page).toHaveURL(/\/login\?error=linkInvalid/);
  await expect(alerts(page)).toContainText("invalid or has expired");
});

test("a short password is refused before reaching the server", async ({ page }) => {
  await page.goto("/signup");
  await ready(page);
  await page.getByLabel("Email", { exact: true }).fill(uniqueEmail("short"));
  await page.getByLabel("Password").fill("short");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(alerts(page)).toHaveText(
    "Choose a password of at least 8 characters.",
  );
});

test("an outside next parameter is ignored", async ({ page, baseURL }) => {
  const email = uniqueEmail("redirect");
  await signUp(page, email, "https://evil.test/steal");
  // Still on this app's own address, at the new workspace's dashboard.
  await expect(page).toHaveURL((url) => url.origin === new URL(baseURL ?? "").origin && /^\/[0-9a-f-]{36}\/dashboard$/.test(url.pathname));
});

test("a form submitted after the session ended leads to sign-in, not an error", async ({
  page,
  context,
}) => {
  await signUp(page, uniqueEmail("expired"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const settings = page.url().replace(/dashboard$/, "settings");

  await page.goto(settings);
  await ready(page);
  await context.clearCookies();
  await page.getByLabel("Workspace name").fill("After expiry");
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("heading", { name: "Sign in to your account" })).toBeVisible();
});

test("a missing page says so plainly", async ({ page }) => {
  await signUp(page, uniqueEmail("lost"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const response = await page.goto(page.url().replace(/dashboard$/, "nope"));
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});
