import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { confirmAgreedFacts, ready, signUp, uniqueEmail, workspaceId } from "./helpers";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const BLOCKING = new Set(["serious", "critical"]);

interface Finding {
  page: string;
  id: string;
  impact: string;
  help: string;
  targets: string[];
}

/**
 * Scans the page with axe and returns its serious and critical violations.
 * Only overlays the app does not render are excluded: the Next.js dev tools.
 * The graphic editor's canvas is an image with a labelled wrapper, so its
 * pixels are not checked for text contrast.
 */
async function scan(page: Page, name: string): Promise<Finding[]> {
  const results = await new AxeBuilder({ page })
    .withTags(TAGS)
    .exclude("nextjs-portal")
    .exclude("[data-nextjs-dev-tools-button]")
    .analyze();
  const findings: Finding[] = [];
  for (const violation of results.violations) {
    if (!BLOCKING.has(violation.impact ?? "")) continue;
    const nodes =
      violation.id === "color-contrast"
        ? violation.nodes.filter((node) => !/(^|[\s>])canvas$/.test(String(node.target.at(-1))))
        : violation.nodes;
    if (!nodes.length) continue;
    findings.push({
      page: name,
      id: violation.id,
      impact: violation.impact ?? "",
      help: violation.help,
      targets: nodes.map((node) => {
        const target = node.target.map(String).join(" ");
        const data = node.any[0]?.data as { fgColor?: string; bgColor?: string; contrastRatio?: number } | undefined;
        return violation.id === "color-contrast" && data?.contrastRatio
          ? `${target} (${data.fgColor} on ${data.bgColor}: ${data.contrastRatio})`
          : target;
      }),
    });
  }
  for (const finding of findings) {
    console.log(`[${finding.page}] ${finding.id} (${finding.impact}): ${finding.help}\n  ${finding.targets.join("\n  ")}`);
  }
  return findings;
}

/** Goes to `path`, waits for the page to settle and scans it. */
async function visit(page: Page, path: string, name: string) {
  await page.goto(path);
  await ready(page);
  await expect(page.getByRole("main")).toBeVisible();
  return scan(page, name);
}

/** Visits a calendar view that should show the one scheduled post, then scans it. */
async function calendar(page: Page, path: string, name: string) {
  await page.goto(path);
  await ready(page);
  await expect(page.getByTestId("calendar-entry")).toHaveCount(1);
  return scan(page, name);
}

test("every main page has no serious or critical accessibility violations, in English and Korean", async ({ page }) => {
  test.setTimeout(300_000);
  // Toasts and dialogs settle at once, so a scan never catches them half faded in.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const findings: Finding[] = [];

  // Signed out.
  findings.push(...(await visit(page, "/login", "login")));
  findings.push(...(await visit(page, "/signup", "signup")));
  findings.push(...(await visit(page, "/auth/demo?provider=google", "demo sign-in")));
  findings.push(...(await visit(page, "/", "landing")));
  // Following a dark device: no cookie, the media query does it.
  await page.emulateMedia({ colorScheme: "dark" });
  findings.push(...(await visit(page, "/", "landing (dark)")));
  findings.push(...(await visit(page, "/login", "login (dark)")));
  await page.emulateMedia({ colorScheme: "light" });

  await signUp(page, uniqueEmail("a11y"));
  await expect(page).toHaveURL(/\/dashboard$/);
  await ready(page);
  const ws = workspaceId(page);
  findings.push(...(await scan(page, "dashboard")));

  // A ready source in the library.
  await page.goto(`/${ws}/library`);
  await ready(page);
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/notes.docx");
  await expect(page.getByTestId("source-row").locator("[data-status]")).toHaveAttribute("data-status", "ready", { timeout: 45_000 });
  await page.reload();
  await ready(page);
  findings.push(...(await scan(page, "library")));
  await page.getByTestId("source-row").getByRole("link").first().click();
  await expect(page).toHaveURL(/\/library\/[0-9a-f-]{36}$/);
  await ready(page);
  findings.push(...(await scan(page, "source")));

  // The Facts page, with what the checks found; then the agreed facts are confirmed, as an owner would.
  await page.goto(`/${ws}/facts`);
  await ready(page);
  await expect(page.getByTestId("bulk-confirm")).toBeVisible({ timeout: 45_000 });
  findings.push(...(await scan(page, "facts")));
  await confirmAgreedFacts(page, ws);
  findings.push(...(await visit(page, `/${ws}/facts?tab=confirmed`, "facts confirmed")));

  // A connected mock Facebook account, so the review page can schedule.
  await page.goto(`/${ws}/settings/accounts`);
  await ready(page);
  await page.getByRole("button", { name: "Connect Facebook" }).click();
  await expect(page).toHaveURL(/connected=facebook/);
  await ready(page);
  findings.push(...(await scan(page, "accounts")));

  // A written campaign.
  findings.push(...(await visit(page, `/${ws}/campaigns/new`, "new campaign")));
  await page.getByLabel("Campaign name").fill("Spring sale");
  await page.getByLabel("Audience").fill("Neighbourhood shoppers");
  await page.getByLabel("Link (optional)").fill("https://shop.example.test/spring");
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Posts written", { exact: true })).toBeVisible({ timeout: 60_000 });
  await ready(page);
  const campaignUrl = page.url();
  findings.push(...(await scan(page, "campaign")));
  findings.push(...(await visit(page, `/${ws}/campaigns`, "campaigns")));

  // A post's review page and its graphic editor.
  await page.goto(campaignUrl);
  await ready(page);
  const card = page.locator('[data-testid="post-card"][data-channel="facebook"][data-language="en"]');
  await card.getByRole("link", { name: "Review" }).click();
  await expect(page).toHaveURL(/\/posts\/[0-9a-f-]{36}$/);
  await ready(page);
  const reviewUrl = page.url();
  findings.push(...(await scan(page, "review")));
  await page.goto(`${reviewUrl}/design`);
  await expect(page.getByTestId("design-canvas")).toBeVisible({ timeout: 20_000 });
  await ready(page);
  findings.push(...(await scan(page, "graphic editor")));

  // Approved and scheduled, so the review page shows its publish panel and the calendar an entry.
  await page.goto(reviewUrl);
  await ready(page);
  const endDate = page.locator('[data-testid="flag"][data-field="promo_end_date"]');
  if (await endDate.count()) {
    await endDate.getByLabel("Date").fill("2027-03-31");
    await endDate.getByRole("button", { name: "Supply" }).click();
    await expect(page.getByText(/^Updated \d+ posts?$/).first()).toBeVisible();
  }
  const terms = page.locator('[data-testid="flag"][data-field="terms"]');
  if (await terms.count()) {
    await terms.getByLabel("Value").fill("New customers only");
    await terms.getByRole("button", { name: "Supply" }).click();
  }
  await expect(page.getByText("Nothing to check.")).toBeVisible({ timeout: 30_000 });
  const review = page.getByTestId("review-panel");
  await expect(review.getByRole("button", { name: "Approve" })).toBeEnabled({ timeout: 30_000 });
  await review.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
  await page.reload();
  await ready(page);
  await page.getByTestId("publish-panel").getByRole("button", { name: "Schedule" }).click();
  // The success toast stays while the pointer rests on it, so its colours are checked too.
  const toast = page.locator('[data-sonner-toast][data-type="success"]');
  await expect(toast).toBeVisible();
  await toast.hover();
  await expect(page.getByTestId("schedules").locator("li").first()).toHaveAttribute("data-status", "scheduled");
  await ready(page);
  await expect(toast).toBeVisible();
  findings.push(...(await scan(page, "review (scheduled)")));
  await page.mouse.move(0, 0);

  // The month around today, and the week that holds the scheduled post.
  const month = `/${ws}/calendar?view=month`;
  await page.goto(month);
  await ready(page);
  const day = await page.getByTestId("calendar-entry").evaluate((entry) => entry.closest("[data-day]")?.getAttribute("data-day"));
  const week = `/${ws}/calendar?view=week&date=${day}`;
  findings.push(...(await calendar(page, month, "calendar month")));
  findings.push(...(await calendar(page, week, "calendar week")));
  findings.push(...(await visit(page, `/${ws}/brand`, "brand")));
  findings.push(...(await visit(page, `/${ws}/settings`, "settings")));
  findings.push(...(await visit(page, `/${ws}/settings/members`, "members")));
  findings.push(...(await visit(page, `/${ws}/settings/approvals`, "approval rules (none)")));
  await page.getByRole("button", { name: "Dates need an owner" }).click();
  await page.getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByTestId("approval-rule-row")).toHaveCount(1);
  findings.push(...(await scan(page, "approval rules")));
  findings.push(...(await visit(page, `/${ws}/notifications`, "notifications")));
  findings.push(...(await visit(page, "/account/sessions", "sessions")));
  findings.push(...(await visit(page, `/${ws}/security`, "security")));

  // Korean, chosen with the language switcher.
  await page.goto(campaignUrl);
  await ready(page);
  await page.getByRole("button", { name: "한국어" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  await expect(page).toHaveURL(campaignUrl);
  await ready(page);
  findings.push(...(await scan(page, "campaign (ko)")));
  findings.push(...(await visit(page, reviewUrl, "review (ko)")));
  findings.push(...(await calendar(page, month, "calendar month (ko)")));
  findings.push(...(await calendar(page, week, "calendar week (ko)")));
  findings.push(...(await visit(page, `/${ws}/facts?tab=confirmed`, "facts (ko)")));
  findings.push(...(await visit(page, `/${ws}/settings/approvals`, "approval rules (ko)")));

  // The main pages again in the dark theme.
  await page.emulateMedia({ colorScheme: "dark" });
  findings.push(...(await visit(page, `/${ws}/dashboard`, "dashboard (dark)")));
  findings.push(...(await visit(page, `/${ws}/library`, "library (dark)")));
  findings.push(...(await visit(page, `/${ws}/facts?tab=confirmed`, "facts (dark)")));
  findings.push(...(await visit(page, campaignUrl, "campaign (dark)")));
  findings.push(...(await visit(page, reviewUrl, "review (dark)")));
  findings.push(...(await calendar(page, month, "calendar month (dark)")));
  findings.push(...(await visit(page, `/${ws}/brand`, "brand (dark)")));
  findings.push(...(await visit(page, `/${ws}/settings/members`, "members (dark)")));
  findings.push(...(await visit(page, `/${ws}/settings/approvals`, "approval rules (dark)")));

  expect(
    findings.map((finding) => `${finding.page}: ${finding.id} (${finding.impact}) ${finding.help} -> ${finding.targets.join(", ")}`),
  ).toEqual([]);
});
