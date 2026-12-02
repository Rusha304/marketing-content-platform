import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { addMember, ready, signUp, uniqueEmail, workspaceId } from "./helpers";

test("owners see audited actions newest first; other members are told the log is for owners", async ({ page, browser }) => {
  const owner = uniqueEmail("activity");
  await signUp(page, owner);
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);

  // Connecting an account in mock mode is audited.
  await page.goto(`/${ws}/settings/accounts`);
  await ready(page);
  await page.getByRole("button", { name: "Connect Facebook" }).click();
  await expect(page).toHaveURL(/connected=facebook/);

  // Inviting someone, and their joining, are audited too.
  const member = await addMember(page, browser, "editor");

  // The tab sits with the other settings tabs.
  await page.goto(`/${ws}/settings/members`);
  await ready(page);
  await page.locator(`nav a[href="/${ws}/settings/activity"]`).click();
  await expect(page).toHaveURL(`http://localhost:3000/${ws}/settings/activity`);

  const entries = page.getByTestId("activity-entry");
  await expect(entries.nth(0)).toHaveAttribute("data-action", "member.joined");
  await expect(entries.nth(1)).toHaveAttribute("data-action", "member.invited");
  await expect(entries.nth(2)).toHaveAttribute("data-action", "account.connected");
  await expect(page.getByTestId("activity-showing")).toBeVisible();
  // None of these is about a post.
  await expect(page.getByTestId("activity-post-link")).toHaveCount(0);

  // Each entry reads as a sentence.
  await expect(entries.nth(0)).toContainText(/editor-[0-9a-f]{8}@example\.test joined as Editor/);
  await expect(entries.nth(1)).toContainText(new RegExp(`${owner.replaceAll(".", "\\.")} invited editor-[0-9a-f]{8}@example\\.test as Editor`));
  await expect(entries.nth(2)).toContainText(`${owner} connected a Facebook account (Facebook Page test account)`);

  const scan = await new AxeBuilder({ page })
    .include('section[aria-labelledby="activity-title"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(scan.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical")).toEqual([]);

  // An editor gets a sentence, not the log.
  await member.goto(`/${ws}/settings/activity`);
  await expect(member.getByTestId("activity-owners-only")).toBeVisible();
  await expect(member.getByTestId("activity-entry")).toHaveCount(0);
  await expect(member.getByTestId("activity-owners-only")).toHaveText("Only owners can see the activity log.");
});
