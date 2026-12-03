import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { ready, signUp, uniqueEmail, workspaceId } from "./helpers";

/** Helpers for the content-type, analytics and strategy specs. */

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/** Serious and critical axe violations on the page, as readable lines (empty when clean). */
export async function axe(page: Page, name: string): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(TAGS).exclude("nextjs-portal").analyze();
  return results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => {
      const nodes = violation.nodes.map((node) => {
        const data = node.any[0]?.data as { fgColor?: string; bgColor?: string; contrastRatio?: number } | undefined;
        const target = node.target.map(String).join(" ");
        return data?.contrastRatio ? `${target} "${node.html.slice(0, 80)}" ${data.fgColor} on ${data.bgColor}: ${data.contrastRatio}` : target;
      });
      return `[${name}] ${violation.id}: ${violation.help} (${nodes.join("; ")})`;
    });
}

/** Scans the current page in light and dark, then returns to light. */
export async function axeBothThemes(page: Page, name: string): Promise<string[]> {
  const found: string[] = [];
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await ready(page);
  found.push(...(await axe(page, `${name} (light)`)));
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  // Loaded in dark, as a person on a dark device would.
  await page.reload();
  await ready(page);
  found.push(...(await axe(page, `${name} (dark)`)));
  await page.emulateMedia({ colorScheme: "light" });
  return found;
}

/** Switches the interface language with the switcher and waits for it. */
export async function useKorean(page: Page) {
  await page.locator('button[name="locale"][value="ko"]').first().click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  await ready(page);
}

export async function useEnglish(page: Page) {
  await page.locator('button[name="locale"][value="en"]').first().click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await ready(page);
}

/** Signs up with a fresh workspace and returns its id. */
export async function freshWorkspace(page: Page, label: string) {
  await signUp(page, uniqueEmail(label));
  await expect(page).toHaveURL(/\/dashboard$/);
  await ready(page);
  return workspaceId(page);
}

/** Adds notes.docx as a fact source and waits until it is ready. */
export async function addFacts(page: Page, ws: string) {
  await page.goto(`/${ws}/library`);
  await ready(page);
  await page.getByTestId("file-input").setInputFiles("tests/fixtures/notes.docx");
  await expect(page.getByTestId("source-row").locator("[data-status]")).toHaveAttribute("data-status", "ready", { timeout: 45_000 });
}

/** Connects a mock account (CHANNELS_MOCK=1) of the given provider. */
export async function connectMock(page: Page, ws: string, provider: "Instagram" | "Facebook" | "Bluesky") {
  await page.goto(`/${ws}/settings/accounts`);
  await ready(page);
  if (provider === "Bluesky") {
    const section = page.getByTestId("accounts-bluesky");
    await section.getByLabel(/handle/i).fill("studio.bsky.social");
    await section.getByLabel(/app password/i).fill("abcd-efgh-ijkl-mnop");
    await section.getByRole("button", { name: /connect/i }).click();
  } else {
    await page.getByRole("button", { name: `Connect ${provider}` }).click();
  }
  await expect(page).toHaveURL(new RegExp(`connected=${provider.toLowerCase()}`));
  await ready(page);
}
