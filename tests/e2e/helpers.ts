import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { expect, type Browser, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db/types";

// MAILPIT_URL points at another local stack when several share this machine.
const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:54324";

export function uniqueEmail(label: string) {
  return `${label}-${randomUUID().slice(0, 8)}@example.test`;
}

export const PASSWORD = "correct horse battery";

/**
 * Waits until the page's scripts have loaded, so a form is hydrated before a
 * test types into it. Without this, dev mode can reset typed values.
 */
export async function ready(page: Page) {
  await page.waitForLoadState("networkidle");
}

/**
 * Waits until a campaign's posts are written and designed. New workspaces
 * show the posts to be read before they are designed ("Posts written by
 * AI"): that step is passed by pressing "Design these posts" once every post
 * is checked.
 */
export async function postsWritten(page: Page, timeout = 60_000) {
  const design = page.getByTestId("design-written");
  const done = page.getByText("Posts written", { exact: true });
  // Writing and designing are two waits now, each as long as a whole campaign took before, with room for a busy machine.
  const each = Math.round(timeout * 1.5);
  await expect(design.or(done).first()).toBeVisible({ timeout: each });
  if (await design.isVisible()) {
    await expect(design).toBeEnabled({ timeout: each });
    await design.click();
  }
  await expect(done).toBeVisible({ timeout: each });
}

/** Messages inside the page, not Next's route announcer. */
export function alerts(page: Page) {
  return page.getByRole("main").getByRole("alert");
}

export async function signUp(page: Page, email: string, next?: string) {
  await page.goto(next ? `/signup?next=${encodeURIComponent(next)}` : "/signup");
  await ready(page);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
}

export async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await ready(page);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

export async function signOut(page: Page) {
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
}

/** The id from a /<workspace>/... URL. */
export function workspaceId(page: Page) {
  const match = /\/([0-9a-f-]{36})\//.exec(new URL(page.url()).pathname);
  if (!match?.[1]) throw new Error(`No workspace in ${page.url()}`);
  return match[1];
}

interface MailSummary {
  ID: string;
  To: { Address: string }[];
}

/** Every email Mailpit holds for exactly this address. */
export async function emailsTo(address: string): Promise<MailSummary[]> {
  const search = await fetch(
    `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`,
  ).then((r) => r.json() as Promise<{ messages: MailSummary[] }>);
  // Search is a substring match, so check the address exactly.
  return search.messages.filter((m) =>
    m.To.some((to) => to.Address.toLowerCase() === address.toLowerCase()),
  );
}

/** Waits for the newest email to `address` and returns its confirm link. */
export async function emailLink(address: string): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const [message] = await emailsTo(address);
        if (!message) return undefined;
        const full = await fetch(`${MAILPIT}/api/v1/message/${message.ID}`).then(
          (r) => r.json() as Promise<{ HTML: string }>,
        );
        link = /href="([^"]*\/auth\/confirm[^"]*)"/.exec(full.HTML)?.[1]?.replaceAll("&amp;", "&");
        return link;
      },
      { timeout: 15_000 },
    )
    .toBeTruthy();
  return link as string;
}

/** Direct database access for setting up states the interface cannot reach. */
export function serviceClient() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("Run pnpm env:local first.");
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Invites a new person with `role` and returns their signed-in page. */
export async function addMember(page: Page, browser: Browser, role: "editor" | "reviewer") {
  const ws = workspaceId(page);
  const email = uniqueEmail(role);
  await page.goto(`/${ws}/settings/members`);
  await ready(page);
  await page.getByLabel("Their email").fill(email);
  await page.getByLabel("Their role").selectOption(role);
  await page.getByRole("button", { name: "Send invite" }).click();
  const link = await page.getByTestId("invite-link").inputValue();
  const member = await (await browser.newContext()).newPage();
  await signUp(member, email, new URL(link).pathname);
  await member.getByRole("button", { name: "Join workspace" }).click();
  await expect(member).toHaveURL(`/${ws}/dashboard`);
  return member;
}

/**
 * Confirms the facts both checks agreed on, from the Facts page, as a person
 * does before prices, discounts and dates may be used. Waits for the checks
 * of a source read moments ago (the page refreshes itself until they run).
 */
export async function confirmAgreedFacts(page: Page, ws: string) {
  await page.goto(`/${ws}/facts`);
  await ready(page);
  const bulk = page.getByTestId("bulk-confirm");
  await expect(bulk).toBeVisible({ timeout: 45_000 });
  await bulk.getByRole("button", { name: "Select the agreed ones" }).click();
  await bulk.getByRole("button", { name: /^Confirm \d+ facts?$/ }).click();
  await expect(page.getByText(/^Confirmed \d+ facts?$/)).toBeVisible();
  await expect(page.getByTestId("bulk-confirm")).toHaveCount(0);
}

