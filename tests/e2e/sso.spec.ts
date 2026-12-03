import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { demoPassword } from "@/lib/auth/mock";
import { ready, serviceClient, signUp, uniqueEmail, workspaceId } from "./helpers";

// Google and Microsoft sign-in through the local demo provider: a workspace
// that requires it, and someone cut off at the provider losing access.

async function demoIdentity(person: string, provider: "google" | "azure", domain: string) {
  const db = serviceClient();
  const tag = randomUUID().slice(0, 6);
  // Unique per run, so names on the demo account chooser never repeat.
  const name = `${person} ${tag}`;
  const email = `${person.toLowerCase().replace(/\s+/g, ".")}.${tag}@${domain}`;
  const secret = process.env.AUTH_MOCK_SECRET;
  if (!secret) throw new Error("AUTH_MOCK_SECRET is not set. Run pnpm env:local.");
  const created = await db.auth.admin.createUser({ email, password: demoPassword(secret, email), email_confirm: true });
  if (created.error) throw created.error;
  const inserted = await db.from("demo_identities").insert({ email, provider, name, hosted_domain: domain });
  if (inserted.error) throw inserted.error;
  return { email, id: created.data.user.id, name };
}

async function signInWithDemo(page: Page, provider: "Google" | "Microsoft", name: string) {
  await page.goto("/login");
  await ready(page);
  await page.getByRole("link", { name: `Continue with ${provider} (demo)` }).click();
  await expect(page).toHaveURL(/\/auth\/demo/);
  await ready(page);
  await page.getByRole("button", { name: `Continue as ${name}` }).click();
}

test("a workspace that requires Google sign-in lets its domain in, refuses passwords, and cuts off someone turned off at the provider", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const olivia = await demoIdentity("Olivia Park", "google", "uni.example");
  const ana = await demoIdentity("Ana Lee", "google", "uni.example");

  // The owner signs in with (demo) Google and gets a workspace.
  await signInWithDemo(page, "Google", olivia.name);
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  const db = serviceClient();

  // Ana, and someone who only has a password, are members too.
  const passwordOnly = uniqueEmail("password-only");
  const other = await (await browser.newContext()).newPage();
  await signUp(other, passwordOnly);
  await expect(other).toHaveURL(/\/dashboard$/);
  const passwordUser = (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find((user) => user.email === passwordOnly)!;
  await db.from("workspace_members").insert([
    { workspace_id: ws, user_id: ana.id, role: "editor" },
    { workspace_id: ws, user_id: passwordUser.id, role: "reviewer" },
  ]);

  // The owner requires Google or Microsoft, from uni.example; the preview names who must sign in again.
  await page.goto(`/${ws}/security`);
  await ready(page);
  const form = page.getByTestId("sign-in-policy");
  await form.getByRole("switch", { name: /Require Google or Microsoft sign-in/ }).click();
  await form.getByLabel("Organisation domains (optional)").fill("uni.example");
  await expect(page.getByTestId("policy-preview")).toContainText(passwordOnly);
  await expect(page.getByTestId("policy-preview")).toContainText("didn't sign in with Google or Microsoft");
  await form.getByRole("button", { name: "Save policy" }).click();
  await expect(page.getByText("Sign-in policy saved")).toBeVisible();
  // The checklist at the top now counts it.
  await page.reload();
  await ready(page);
  await expect(page.locator('[data-testid="security-posture"] [data-item="ssoRequired"]')).toHaveAttribute("data-ok", "true");
  await expect(page.locator('[data-testid="security-posture"] [data-item="secondOwner"]')).toHaveAttribute("data-ok", "false");

  // The password-only member is asked to sign in the required way.
  await other.goto(`/${ws}/dashboard`);
  await expect(other.getByTestId("access-blocked")).toHaveAttribute("data-reason", "sso_required");
  await expect(other.getByRole("heading", { name: "Sign in with Google or Microsoft" })).toBeVisible();

  // Ana signs in with (demo) Google and works as usual.
  const anaPage = await (await browser.newContext()).newPage();
  await signInWithDemo(anaPage, "Google", ana.name);
  await expect(anaPage).toHaveURL(`/${ws}/dashboard`);
  await anaPage.goto("/account/sessions");
  await ready(anaPage);
  await expect(anaPage.locator('[data-testid="session"][data-current="true"]')).toContainText("Google (demo)");

  // The university's IT turns Ana's account off; the owner checks sign-ins now.
  await page.goto(`/auth/demo?provider=google`);
  await ready(page);
  await page.getByTestId("demo-admin").getByRole("button", { name: `Turn off ${ana.email}` }).click();
  await expect(page.getByTestId("demo-admin")).toContainText(`${ana.email}: Turned off`);
  await page.goto(`/${ws}/security`);
  await ready(page);
  await page.getByRole("button", { name: "Check sign-ins now" }).click();
  await expect(page.getByText(/Checking \d+ sign-ins?\./)).toBeVisible();

  // Within moments, Ana's next click is refused.
  await expect(async () => {
    await anaPage.goto(`/${ws}/campaigns`);
    await expect(anaPage.getByTestId("access-blocked")).toHaveAttribute("data-reason", "idp_revoked", { timeout: 2_000 });
  }).toPass({ timeout: 45_000 });
  await expect(anaPage.getByRole("heading", { name: "Your sign-in was turned off" })).toBeVisible();

  // And the owner sees it in the security log.
  await page.reload();
  await ready(page);
  await expect(page.locator('[data-kind="idp_revoked"]').first()).toBeVisible();

  // Turned off at the provider, Ana cannot sign in through it again.
  await anaPage.getByRole("button", { name: "Sign in again" }).click();
  await expect(anaPage).toHaveURL(/\/login/);
  await anaPage.getByRole("link", { name: "Continue with Google (demo)" }).click();
  await ready(anaPage);
  await anaPage.getByRole("button", { name: `Continue as ${ana.name}` }).click();
  await expect(anaPage.getByText("This account is turned off at Google, so it can't sign in.")).toBeVisible();

  await other.context().close();
  await anaPage.context().close();
  await db.from("demo_identities").delete().in("email", [olivia.email, ana.email]);
});
