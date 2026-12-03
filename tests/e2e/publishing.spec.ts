import { expect, test, type Page } from "@playwright/test";
import { confirmAgreedFacts, ready, signUp, uniqueEmail, workspaceId } from "./helpers";

/** Signs up and writes an English campaign from notes.docx in mock mode, then returns to its page. */
async function campaign(page: Page) {
  await signUp(page, uniqueEmail("publish"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  await page.goto(`/${ws}/library`);
  await ready(page);
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/notes.docx");
  await expect(page.getByTestId("source-row").locator("[data-status]")).toHaveAttribute("data-status", "ready", { timeout: 45_000 });
  await confirmAgreedFacts(page, ws);
  await page.goto(`/${ws}/campaigns/new`);
  await ready(page);
  await page.getByLabel("Campaign name").fill("Spring sale");
  await page.getByLabel("Audience").fill("Neighbourhood shoppers");
  await page.getByLabel("Link (optional)").fill("https://shop.example.test/spring");
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Posts written", { exact: true })).toBeVisible({ timeout: 60_000 });
  return { ws, url: page.url() };
}

/**
 * Supplies the missing details and approves the post as the workspace's only
 * member, waiting for its images (or, with `images: false`, for their export to fail).
 */
async function approve(page: Page, campaignUrl: string, channel: string, { images = true } = {}) {
  await page.goto(campaignUrl);
  await ready(page);
  await page.locator(`[data-testid="post-card"][data-channel="${channel}"][data-language="en"]`).getByRole("link", { name: "Review" }).click();
  await expect(page).toHaveURL(/\/posts\/[0-9a-f-]{36}$/);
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
  const panel = page.getByTestId("review-panel");
  await expect(panel.getByRole("button", { name: "Approve" })).toBeEnabled({ timeout: 30_000 });
  await panel.getByRole("button", { name: "Approve" }).click();
  if (images) await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
  else await expect(panel.getByText("The images couldn't be exported. Try again.")).toBeVisible({ timeout: 60_000 });
  await page.reload();
  await ready(page);
  return page.url();
}

test("accounts connect in mock mode, and an approved post publishes now with a link to it", async ({ page }) => {
  test.setTimeout(180_000);
  const { ws, url } = await campaign(page);

  await page.goto(`/${ws}/settings/accounts`);
  await ready(page);
  await expect(page.getByText(/Mock mode is on/)).toBeVisible();
  const bluesky = page.getByTestId("bluesky-form");
  await bluesky.getByLabel("Handle").fill("studio.bsky.social");
  await bluesky.getByLabel("App password").fill("abcd-efgh-ijkl-mnop");
  await bluesky.getByRole("button", { name: "Connect Bluesky" }).click();
  await expect(page.getByTestId("accounts-bluesky").getByTestId("account")).toHaveAttribute("data-status", "active");
  // Following a link cannot connect an account: it only leads back to this page.
  await page.goto(`/api/oauth/facebook/start?workspace=${ws}`);
  await expect(page).toHaveURL(new RegExp(`/${ws}/settings/accounts$`));
  await ready(page);
  await expect(page.getByTestId("accounts-facebook").getByTestId("account")).toHaveCount(0);
  // OAuth channels connect a stand-in account in mock mode.
  await page.getByRole("button", { name: "Connect Facebook" }).click();
  await expect(page).toHaveURL(/connected=facebook/);
  await expect(page.getByTestId("accounts-facebook").getByTestId("account")).toHaveCount(1);

  await approve(page, url, "bluesky");
  const publish = page.getByTestId("publish-panel");
  await publish.getByRole("button", { name: "Publish now" }).click();
  await expect(page.getByText("Publishing now")).toBeVisible();
  await expect(publish.getByTestId("schedules").locator("li").first()).toHaveAttribute("data-status", "published", { timeout: 60_000 });
  await expect(publish.getByRole("link", { name: "View post" })).toHaveAttribute("href", /^https:\/\/example\.test\/bluesky\//);
  await expect(page.getByTestId("review-panel")).toHaveAttribute("data-status", "published");

  // The export pack has the text and the approved images for posting by hand.
  const pack = page.getByTestId("export-pack");
  await expect(pack.getByRole("button", { name: "Download images" })).toBeEnabled();
  const [file] = await Promise.all([page.waitForEvent("download"), pack.getByRole("button", { name: "Download images" }).click()]);
  expect(file.suggestedFilename()).toMatch(/^bluesky-en/);

  // Disconnecting asks first; Cancel puts focus back, and afterwards focus stays on the channel.
  await page.goto(`/${ws}/settings/accounts`);
  await ready(page);
  const section = page.getByTestId("accounts-bluesky");
  await section.getByRole("button", { name: "Disconnect" }).click();
  await page.keyboard.press("Escape");
  await expect(section.getByRole("button", { name: "Disconnect" })).toBeFocused();
  await section.getByRole("button", { name: "Disconnect" }).click();
  await section.getByRole("group").getByRole("button", { name: "Disconnect" }).click();
  await expect(section.getByTestId("account")).toHaveAttribute("data-status", "disconnected");
  await expect(section.getByRole("heading", { name: "Bluesky" })).toBeFocused();
});

test("the campaign page leads to publishing, and Publish now makes missing images first", async ({ page }) => {
  test.setTimeout(180_000);
  const { ws, url } = await campaign(page);
  // Before anything is approved, the page says how a post gets to publishing.
  await expect(page.getByTestId("how-to-publish")).toBeVisible();
  await expect(page.getByTestId("ready-to-publish")).toHaveCount(0);
  await page.goto(`/${ws}/settings/accounts`);
  await ready(page);
  await page.getByRole("button", { name: "Connect Facebook" }).click();
  await expect(page).toHaveURL(/connected=facebook/);

  // Approved, but the export broke off: the first image reached storage and the
  // connection dropped before the browser heard back, so it was never recorded.
  const uploads = "**/object/upload/sign/renders/**";
  await page.route(uploads, async (route) => {
    await route.fetch();
    await route.abort();
  });
  await approve(page, url, "facebook", { images: false });
  await page.unroute(uploads);

  await page.goto(url);
  await ready(page);
  const next = page.getByTestId("ready-to-publish");
  await expect(next.getByRole("heading", { name: "1 post ready to publish" })).toBeVisible();
  await expect(page.getByTestId("how-to-publish")).toHaveCount(0);
  const card = page.locator('[data-testid="post-card"][data-channel="facebook"][data-language="en"]');
  await card.getByRole("link", { name: "Publish or schedule" }).click();
  await expect(page).toHaveURL(/\/posts\/[0-9a-f-]{36}#publishing$/);
  const publish = page.getByTestId("publish-panel");
  await expect(publish).toBeInViewport();
  await expect(publish.getByText(/make its images first/)).toBeVisible();

  // If making them fails, nothing is published and the panel says so.
  await page.route(uploads, (route) => route.abort());
  await publish.getByRole("button", { name: "Publish now" }).click();
  await expect(publish.getByRole("alert")).toHaveText("The images couldn't be exported. Try again.", { timeout: 60_000 });
  await expect(publish.getByTestId("schedules")).toHaveCount(0);
  await page.unroute(uploads);

  // Tried again, the images are made and it publishes; no stale failure stays on the page.
  await publish.getByRole("button", { name: "Publish now" }).click();
  await expect(page.getByText("Publishing now")).toBeVisible({ timeout: 60_000 });
  await expect(publish.getByTestId("schedules").locator("li").first()).toHaveAttribute("data-status", "published", { timeout: 60_000 });
  await expect(page.getByText("This version's images haven't been exported yet.")).toHaveCount(0);
  await expect(page.getByText("The images couldn't be exported. Try again.")).toHaveCount(0);

  // Back on the campaign page the card leads to the published post's publishing section, and nothing waits to be published.
  await page.goto(url);
  await ready(page);
  await expect(card.getByTestId("post-status")).toHaveText("Published");
  await expect(card.getByTestId("post-action")).toHaveText("Open");
  await expect(card.getByTestId("post-action")).toHaveAttribute("href", /#publishing$/);
  await expect(page.getByTestId("ready-to-publish")).toHaveCount(0);
});

test("a scheduled post can be cancelled, and editing an approved post cancels its schedule after asking", async ({ page }) => {
  test.setTimeout(180_000);
  const { ws, url } = await campaign(page);
  await page.goto(`/${ws}/settings/accounts`);
  await ready(page);
  await page.getByRole("button", { name: "Connect Facebook" }).click();
  await expect(page).toHaveURL(/connected=facebook/);

  await approve(page, url, "facebook");
  const publish = page.getByTestId("publish-panel");
  // A time already gone is refused: only Publish now means now.
  const chosen = await publish.getByLabel(/Date and time/).inputValue();
  await publish.getByLabel(/Date and time/).fill("2020-01-01T09:00");
  await publish.getByRole("button", { name: "Schedule" }).click();
  await expect(page.getByText("That time has already passed. Choose a later time, or use Publish now.")).toBeVisible();
  await expect(publish.getByTestId("schedules")).toHaveCount(0);
  await publish.getByLabel(/Date and time/).fill(chosen);
  await publish.getByRole("button", { name: "Schedule" }).click();
  await expect(publish.getByTestId("schedules").locator("li").first()).toHaveAttribute("data-status", "scheduled");
  await expect(page.getByTestId("review-panel")).toHaveAttribute("data-status", "scheduled");
  await publish.getByTestId("schedules").getByRole("button", { name: "Cancel" }).click();
  await expect(publish.getByTestId("schedules").locator("li").first()).toHaveAttribute("data-status", "cancelled");
  await expect(page.getByTestId("review-panel")).toHaveAttribute("data-status", "approved");

  // Scheduled again, then the post is opened for edits: the schedule goes, after a warning.
  await publish.getByRole("button", { name: "Schedule" }).click();
  await expect(publish.getByTestId("schedules").locator("li").first()).toHaveAttribute("data-status", "scheduled");
  const panel = page.getByTestId("review-panel");
  await panel.getByRole("button", { name: "Edit approved post" }).click();
  await expect(panel.getByText(/anything scheduled from this version is cancelled/)).toBeVisible();
  await panel.getByRole("button", { name: "Edit anyway" }).click();
  await expect(panel).toHaveAttribute("data-status", "draft");
  await expect(publish.getByTestId("schedules").locator("li").first()).toHaveAttribute("data-status", "cancelled");
});

test("the calendar shows a scheduled post, and dragging it to another day moves it", async ({ page }) => {
  test.setTimeout(180_000);
  const { ws, url } = await campaign(page);
  await page.goto(`/${ws}/settings/accounts`);
  await ready(page);
  await page.getByRole("button", { name: "Connect Facebook" }).click();
  await expect(page).toHaveURL(/connected=facebook/);
  await approve(page, url, "facebook");
  await page.getByTestId("publish-panel").getByRole("button", { name: "Schedule" }).click();
  await expect(page.getByTestId("schedules").locator("li").first()).toHaveAttribute("data-status", "scheduled");

  await page.getByRole("link", { name: "Calendar" }).click();
  await expect(page).toHaveURL(/\/calendar/);
  await ready(page);
  const entry = page.getByTestId("calendar-entry");
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("Facebook");
  const time = (await entry.getByRole("link").first().textContent())?.match(/\d{1,2}:\d{2}/)?.[0];

  // Two days later in the month grid: the entry moves there, keeping its time of day.
  const from = await entry.evaluate((element) => element.closest("[data-day]")?.getAttribute("data-day"));
  const days = await page.locator("[data-day]").evaluateAll((cells) => [...new Set(cells.map((cell) => cell.getAttribute("data-day")))]);
  const target = days[days.indexOf(from!) + 2]!;
  await entry.dragTo(page.locator(`[data-day="${target}"]`).first());
  await expect(page.locator(`[data-day="${target}"]`).getByTestId("calendar-entry")).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator(`[data-day="${target}"]`).getByTestId("calendar-entry")).toContainText(time!);

  // The keyboard way: Reschedule opens a form for the exact time.
  await page.getByTestId("calendar-entry").getByRole("button", { name: /^Reschedule the/ }).click();
  const dialog = page.getByTestId("move-dialog");
  await dialog.getByLabel("Time").fill("10:30");
  await dialog.getByRole("button", { name: "Move post" }).click();
  await expect(page.getByTestId("calendar-entry")).toContainText("10:30", { timeout: 15_000 });
  // Focus follows the entry, so the keyboard user carries on from where it is now.
  await expect(page.getByTestId("calendar-entry").getByRole("button", { name: /^Reschedule the/ })).toBeFocused();
});
