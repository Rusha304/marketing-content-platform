import { expect, test } from "@playwright/test";
import { ready, signUp, uniqueEmail } from "./helpers";

test("the whole interface switches to Korean and remembers it", async ({ page }) => {
  await signUp(page, uniqueEmail("ko"));
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.getByRole("button", { name: "한국어" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  await expect(page.getByRole("heading", { name: "My workspace에 오신 것을 환영합니다" })).toBeVisible();
  await expect(page.getByText("내 역할: 소유자")).toBeVisible();
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("link", { name: "설정" })).toBeVisible();

  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("a Korean browser gets Korean before choosing", async ({ browser }) => {
  const context = await browser.newContext({ locale: "ko-KR" });
  const page = await context.newPage();
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "계정에 로그인" })).toBeVisible();
  await context.close();
});

test("a new Korean user's first workspace gets a Korean name", async ({ browser }) => {
  const context = await browser.newContext({ locale: "ko-KR" });
  const page = await context.newPage();
  await page.goto("/signup");
  await ready(page);
  await page.getByLabel("이메일", { exact: true }).fill(uniqueEmail("kr"));
  await page.getByLabel("비밀번호").fill("correct horse battery");
  await page.getByRole("button", { name: "계정 만들기" }).click();
  await expect(page.getByRole("heading", { name: "내 워크스페이스에 오신 것을 환영합니다" })).toBeVisible();
  await context.close();
});
