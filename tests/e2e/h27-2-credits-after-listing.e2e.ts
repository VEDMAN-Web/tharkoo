import { mkdirSync } from "node:fs";
import { expect, hasHorizontalScroll, loginUi, newUserApi, test } from "./helpers";

/** H27.2: the Buy credits page keeps its shape when it is opened from a category page without a full reload (their styles once clashed). */

const SHOTS = process.env.H272_SHOTS_DIR ?? "";

test("Buy credits keeps its shape after a category page", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const { api, email } = await newUserApi(baseURL!, "h272");
  await api.dispose();
  await loginUi(page, email, undefined, "/jobs/");
  await page.evaluate(() => (window as unknown as { next: { router: { push(path: string): void } } }).next.router.push("/u/account/credits/"));
  await page.waitForURL("**/u/account/credits/");
  const picker = page.locator('[data-tk="credit-packs"]');
  await expect(picker).toBeVisible();
  const width = page.viewportSize()!.width;
  for (const pack of await picker.locator('[data-tk="recharge-pack"]').all()) {
    const box = (await pack.boundingBox())!;
    const price = (await pack.locator('[data-tk="pack-rupees"]').boundingBox())!;
    expect(box.width).toBeGreaterThan(120);
    expect(price.x + price.width).toBeLessThanOrEqual(box.x + box.width);
  }
  for (const box of await page.locator('[data-tk="credit-duo"] > *').all()) {
    const at = (await box.boundingBox())!;
    expect(at.x + at.width).toBeLessThanOrEqual(width);
  }
  expect(await hasHorizontalScroll(page)).toBe(false);
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/after-${width}.png`, fullPage: true });
    await page.addStyleTag({ content: ".tkp{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:8px}@media (max-width:599px){.tkp{display:grid;grid-template-columns:1fr auto 1fr;width:100%}}" });
    await page.screenshot({ path: `${SHOTS}/before-${width}.png`, fullPage: true });
  }
});
