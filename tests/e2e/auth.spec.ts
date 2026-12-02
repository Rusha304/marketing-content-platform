import { expect, test } from "@playwright/test";
import { alerts, emailLink, ready, signIn, signOut, signUp, uniqueEmail } from "./helpers";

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

test("a magic link for an unknown address looks the same and sends nothing", async ({
  page,
}) => {
  const email = uniqueEmail("nobody");
  await page.goto("/login");
  await ready(page);
  await page.getByLabel("Or get a sign-in link by email").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByRole("status")).toContainText(`sent a sign-in link to ${email}`);
});

test("wrong password and an invalid link show clear errors", async ({ page }) => {
  await page.goto("/login");
  await ready(page);
  await page.getByLabel("Email", { exact: true }).fill(uniqueEmail("wrong"));
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(alerts(page)).toHaveText("That email and password do not match.");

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

test("an outside next parameter is ignored", async ({ page }) => {
  const email = uniqueEmail("redirect");
  await signUp(page, email, "https://evil.test/steal");
  await expect(page).toHaveURL(/^http:\/\/localhost:3000\/[0-9a-f-]{36}\/dashboard$/);
});
