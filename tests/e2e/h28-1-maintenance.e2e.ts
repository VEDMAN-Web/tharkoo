import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD, expect, hasHorizontalScroll, loginUi, test } from "./helpers";

/** H28.1: the maintenance pop-up covers public pages, not the admin, while its switch in Settings is on. */

const SHOTS = process.env.H281_SHOTS_DIR ?? "";

async function setSwitch(page: Page, on: boolean) {
  await page.goto("/admin/settings/?tab=emergency");
  const row = page.locator('[data-tk="emergency-switch"][data-key="maintenance"]');
  const toggle = row.getByRole("switch");
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute("aria-checked")) === String(on)) return;
  await toggle.click();
  if (on) await page.getByRole("button", { name: "Turn on" }).click();
  await expect(toggle).toHaveAttribute("aria-checked", String(on));
}

test("the maintenance pop-up covers the site and leaves the admin alone", async ({ page, browser, baseURL }) => {
  test.setTimeout(180_000);
  await loginUi(page, ADMIN_EMAIL, ADMIN_PASSWORD, "/admin/");
  const visitor = await (await browser.newContext({ baseURL, viewport: page.viewportSize() })).newPage();
  const popup = visitor.locator('[data-tk="maintenance"]');
  await setSwitch(page, true);
  try {
    await visitor.goto("/");
    await expect(popup).toBeVisible();
    await expect(popup).toContainText("Website under maintenance");
    await expect(visitor.locator('[data-tk="age-gate"]')).toHaveCount(0);
    expect(await hasHorizontalScroll(visitor)).toBe(false);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await visitor.waitForTimeout(800);
      await visitor.screenshot({ path: `${SHOTS}/on-${page.viewportSize()!.width}.png` });
    }
    await visitor.keyboard.press("Escape");
    await expect(popup).toBeVisible();
    await visitor.goto("/jobs/");
    await expect(popup).toBeVisible();
    await page.goto("/admin/");
    await expect(page.locator('[data-tk="maintenance"]')).toHaveCount(0);
  } finally {
    await setSwitch(page, false);
  }
  await visitor.goto("/");
  await expect(popup).toHaveCount(0);
});
