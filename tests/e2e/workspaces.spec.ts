import { expect, test } from "@playwright/test";
import {
  alerts,
  PASSWORD,
  ready,
  serviceClient,
  signUp,
  uniqueEmail,
  workspaceId,
} from "./helpers";

test("an owner invites an editor, who joins with that role and cannot manage members", async ({
  page,
  browser,
  baseURL,
}) => {
  const owner = uniqueEmail("owner");
  const editor = uniqueEmail("editor");
  await signUp(page, owner);
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);

  await page.goto(`/${ws}/settings/members`);
  await ready(page);
  await page.getByLabel("Their email").fill(editor);
  await page.getByLabel("Their role").selectOption("editor");
  await page.getByRole("button", { name: "Send invite" }).click();
  await expect(page.getByText(`Invite created for ${editor}.`)).toBeVisible();
  const link = await page.getByTestId("invite-link").inputValue();
  expect(new URL(link).origin).toBe(new URL(baseURL ?? "").origin);
  expect(new URL(link).pathname).toMatch(/^\/invite\/[0-9a-f]{64}$/);
  await expect(page.getByRole("listitem").filter({ hasText: editor })).toBeVisible();

  // The invitee has no account yet.
  const context = await browser.newContext();
  const invitee = await context.newPage();
  await invitee.goto(link);
  await expect(invitee).toHaveURL(/\/login\?next=%2Finvite%2F/);
  await invitee.getByRole("link", { name: "Create account" }).click();
  await expect(invitee).toHaveURL(/\/signup\?next=%2Finvite%2F/);
  await ready(invitee);
  await invitee.getByLabel("Email", { exact: true }).fill(editor);
  await invitee.getByLabel("Password").fill("correct horse battery");
  await invitee.getByRole("button", { name: "Create account" }).click();

  await expect(invitee.getByRole("heading", { name: "Join My workspace" })).toBeVisible();
  await invitee.getByRole("button", { name: "Join workspace" }).click();
  await expect(invitee).toHaveURL(`/${ws}/dashboard`);
  await expect(invitee.getByText("Your role: Editor")).toBeVisible();

  // Joining through the invite did not create a spare workspace.
  await ready(invitee);
  await invitee.getByRole("button", { name: "Switch workspace" }).click();
  await expect(invitee.getByRole("menuitem")).toHaveCount(2); // the workspace + "New workspace"
  await invitee.keyboard.press("Escape");

  await invitee.goto(`/${ws}/settings/members`);
  await expect(invitee.getByText("Only owners can invite people or change roles.")).toBeVisible();
  await expect(invitee.getByLabel("Their email")).toHaveCount(0);
  await expect(invitee.getByRole("button", { name: "Remove" })).toHaveCount(0);

  await invitee.goto(`/${ws}/settings`);
  await expect(invitee.getByLabel("Workspace name")).toBeDisabled();

  // The owner changes the editor's role.
  await page.reload();
  await ready(page);
  const row = page.getByTestId("member-row").filter({ hasText: editor });
  await row.getByRole("combobox").selectOption("reviewer");
  await row.getByRole("button", { name: "Save" }).click();
  await expect(row.getByRole("status")).toHaveText("Saved");
  // The select keeps the saved value, so saving again does not undo it.
  await expect(row.getByRole("combobox")).toHaveValue("reviewer");

  await invitee.goto(`/${ws}/dashboard`);
  await expect(invitee.getByText("Your role: Reviewer")).toBeVisible();
  await context.close();
});

test("the last owner cannot demote themselves", async ({ page }) => {
  await signUp(page, uniqueEmail("solo"));
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto(`/${workspaceId(page)}/settings/members`);
  await ready(page);

  const row = page.getByTestId("member-row").first();
  await row.getByRole("combobox").selectOption("editor");
  await row.getByRole("button", { name: "Save" }).click();
  await expect(row.getByRole("alert")).toContainText("needs at least one owner");
});

test("an invite for someone else cannot be accepted", async ({ page, browser }) => {
  await signUp(page, uniqueEmail("owner"));
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto(`/${workspaceId(page)}/settings/members`);
  await ready(page);
  const invited = uniqueEmail("invited");
  await page.getByLabel("Their email").fill(invited);
  await page.getByRole("button", { name: "Send invite" }).click();
  const link = await page.getByTestId("invite-link").inputValue();

  const context = await browser.newContext();
  const other = await context.newPage();
  await signUp(other, uniqueEmail("other"));
  await expect(other).toHaveURL(/\/dashboard$/);
  await other.goto(link);
  await expect(alerts(other)).toContainText(`This invite is for ${invited}`);
  await expect(other.getByRole("button", { name: "Join workspace" })).toHaveCount(0);
  await context.close();
});

test("an owner renames the workspace, creates another and switches between them", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("switch"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const first = workspaceId(page);

  await page.goto(`/${first}/settings`);
  await ready(page);
  await page.getByLabel("Workspace name").fill("Seoul Studio");
  await page.getByLabel("Time zone").selectOption("Asia/Seoul");
  await page.getByLabel("Default language for posts").selectOption("ko");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved");
  await expect(page.getByLabel("Time zone")).toHaveValue("Asia/Seoul");
  await expect(page.getByLabel("Default language for posts")).toHaveValue("ko");

  // A second save of another field keeps the first change.
  await page.getByLabel("Workspace name").fill("Seoul Studio");
  await page.getByRole("button", { name: "Save" }).click();
  await page.reload();
  await expect(page.getByLabel("Time zone")).toHaveValue("Asia/Seoul");
  await expect(page.getByRole("button", { name: "Switch workspace" })).toContainText(
    "Seoul Studio",
  );

  await ready(page);
  await page.getByRole("button", { name: "Switch workspace" }).click();
  await page.getByRole("menuitem", { name: "New workspace" }).click();
  await expect(page).toHaveURL(/\/workspaces\/new$/);
  await ready(page);
  await page.getByLabel("Workspace name").fill("Busan Shop");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByRole("heading", { name: "Welcome to Busan Shop" })).toBeVisible();
  const second = workspaceId(page);
  expect(second).not.toBe(first);

  await ready(page);
  await page.getByRole("button", { name: "Switch workspace" }).click();
  await page.getByRole("menuitem", { name: /Seoul Studio/ }).click();
  await expect(page).toHaveURL(`/${first}/dashboard`);

  // Home remembers the last workspace.
  await page.goto("/");
  await expect(page).toHaveURL(`/${first}/dashboard`);
});

test("someone else's workspace is a 404", async ({ page, browser }) => {
  await signUp(page, uniqueEmail("a"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const theirs = workspaceId(page);

  const context = await browser.newContext();
  const outsider = await context.newPage();
  await signUp(outsider, uniqueEmail("b"));
  await expect(outsider).toHaveURL(/\/dashboard$/);
  const response = await outsider.goto(`/${theirs}/settings/members`);
  expect(response?.status()).toBe(404);
  await expect(outsider.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await context.close();
});

test("someone with no workspace can still sign out", async ({ page, browser }) => {
  // An owner removes the only other member, who then has no workspace.
  const owner = uniqueEmail("owner");
  const member = uniqueEmail("member");
  await signUp(page, owner);
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  await page.goto(`/${ws}/settings/members`);
  await ready(page);
  await page.getByLabel("Their email").fill(member);
  await page.getByRole("button", { name: "Send invite" }).click();
  const link = await page.getByTestId("invite-link").inputValue();

  const context = await browser.newContext();
  const other = await context.newPage();
  await signUp(other, member, new URL(link).pathname);
  await other.getByRole("button", { name: "Join workspace" }).click();
  await expect(other).toHaveURL(`/${ws}/dashboard`);

  await page.reload();
  await ready(page);
  await page.getByRole("button", { name: `More actions for ${member}` }).click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  const dialog = page.getByTestId("member-dialog");
  await expect(dialog.getByText("No posts they scheduled are waiting to go out.")).toBeVisible();
  await dialog.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByTestId("member-row").filter({ hasText: member })).toHaveCount(0);

  await other.goto("/");
  await expect(other).toHaveURL(/\/workspaces\/new$/);
  await expect(other.getByRole("button", { name: "한국어" })).toBeVisible();
  await other.getByRole("button", { name: "Sign out" }).click();
  await expect(other).toHaveURL(/\/login/);
  await context.close();
});

test("an invalid invite link offers a way back", async ({ page }) => {
  await signUp(page, uniqueEmail("stray"));
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto(`/invite/${"a".repeat(64)}`);
  await expect(alerts(page)).toContainText("invalid, has expired or has already been used");
  await page.getByRole("link", { name: "Go to my workspace" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

async function inviteLink(page: import("@playwright/test").Page, email: string) {
  await page.goto(`/${workspaceId(page)}/settings/members`);
  await ready(page);
  await page.getByLabel("Their email").fill(email);
  await page.getByRole("button", { name: "Send invite" }).click();
  return page.getByTestId("invite-link").inputValue();
}

test("joining after the session ended comes back to the invite", async ({ page, browser }) => {
  await signUp(page, uniqueEmail("owner"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  const invited = uniqueEmail("late");
  const link = await inviteLink(page, invited);

  const context = await browser.newContext();
  const invitee = await context.newPage();
  await signUp(invitee, invited, new URL(link).pathname);
  await expect(invitee.getByRole("button", { name: "Join workspace" })).toBeVisible();
  await ready(invitee);

  await context.clearCookies();
  await invitee.getByRole("button", { name: "Join workspace" }).click();
  await expect(invitee).toHaveURL(/\/login\?next=%2Finvite%2F[0-9a-f]{64}$/);

  // Sign in on the page we were sent to, which carries the invite.
  await ready(invitee);
  await invitee.getByLabel("Email", { exact: true }).fill(invited);
  await invitee.getByLabel("Password").fill(PASSWORD);
  await invitee.getByRole("button", { name: "Sign in", exact: true }).click();
  await invitee.getByRole("button", { name: "Join workspace" }).click();
  await expect(invitee).toHaveURL(`/${ws}/dashboard`);

  // No workspace of their own was created along the way.
  await ready(invitee);
  await invitee.getByRole("button", { name: "Switch workspace" }).click();
  await expect(invitee.getByRole("menuitem")).toHaveCount(2);
  await context.close();
});

test("signing out from someone else's invite comes back to it", async ({ page, browser }) => {
  await signUp(page, uniqueEmail("owner"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const invited = uniqueEmail("meant");
  const link = await inviteLink(page, invited);

  const context = await browser.newContext();
  const other = await context.newPage();
  await signUp(other, uniqueEmail("other"));
  await expect(other).toHaveURL(/\/dashboard$/);
  await other.goto(link);
  await ready(other);
  await expect(other.getByRole("button", { name: "Sign out" })).toHaveCount(1);
  await other.getByRole("button", { name: "Sign out" }).click();
  await expect(other).toHaveURL(/\/login\?next=%2Finvite%2F[0-9a-f]{64}$/);

  await other.getByRole("link", { name: "Create account" }).click();
  await expect(other).toHaveURL(/\/signup\?next=%2Finvite%2F/);
  await ready(other);
  await other.getByLabel("Email", { exact: true }).fill(invited);
  await other.getByLabel("Password").fill(PASSWORD);
  await other.getByRole("button", { name: "Create account" }).click();
  await expect(other.getByRole("button", { name: "Join workspace" })).toBeVisible();
  await context.close();
});

test("settings keep a time zone and language stored outside the form", async ({ page }) => {
  await signUp(page, uniqueEmail("kept"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  const { error } = await serviceClient()
    .from("workspaces")
    .update({ timezone: "US/Pacific", default_language: "pt-BR" })
    .eq("id", ws);
  expect(error).toBeNull();

  await page.goto(`/${ws}/settings`);
  await ready(page);
  await expect(page.getByLabel("Time zone")).toHaveValue("US/Pacific");
  await expect(page.getByLabel("Default language for posts")).toHaveValue("pt-BR");

  await page.getByLabel("Workspace name").fill("Renamed only");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved");

  const { data } = await serviceClient()
    .from("workspaces")
    .select("name, timezone, default_language")
    .eq("id", ws)
    .single();
  expect(data).toEqual({
    name: "Renamed only",
    timezone: "US/Pacific",
    default_language: "pt-BR",
  });
});

test("a name of only unusual spaces gets the name message, not a generic error", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("blank"));
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto(`/${workspaceId(page)}/settings`);
  await ready(page);
  await page.getByLabel("Workspace name").fill("\u0085");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(alerts(page)).toHaveText("Enter a name of up to 120 characters.");
});
