import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { ObjectId } from "mongodb";
import { ADMIN_EMAIL, ADMIN_PASSWORD, expect, hasHorizontalScroll, loginUi, newApi, registerApi, test, uniqueEmail, USER_PASSWORD, withLocalDb } from "./helpers";
import { fillNewPostAd } from "./flows";

test.use({ actionTimeout: 20_000 });

/** H28.2: with "Hold every new ad for review" on, an ad is seen by nobody but its owner until a person approves it, and a photo that does not load shows the Tharkoo picture. */

const SHOTS = process.env.H282_SHOTS_DIR ?? "";
const PLACEHOLDER = /ad-photo\.webp/;

async function shot(page: Page, name: string) {
  expect(await hasHorizontalScroll(page), `${name}: no sideways scroll`).toBe(false);
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${SHOTS}/${name}-${page.viewportSize()!.width}.png` });
}

async function setHold(page: Page, on: boolean) {
  await page.goto("/admin/settings/?tab=emergency");
  const toggle = page.locator('[data-tk="emergency-switch"][data-key="holdNewAds"]').getByRole("switch");
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute("aria-checked")) === String(on)) return;
  await toggle.click();
  if (on) await page.getByRole("button", { name: "Turn on" }).click();
  await expect(toggle).toHaveAttribute("aria-checked", String(on));
}

test("an ad waits for approval from posting to going live, again after a change, and can be sent back", async ({ page: seller, browser, baseURL }) => {
  test.setTimeout(420_000);
  const base = baseURL!;
  const size = { baseURL, viewport: seller.viewportSize() };
  const admin = await (await browser.newContext(size)).newPage();
  const visitor = await (await browser.newContext(size)).newPage();
  await loginUi(admin, ADMIN_EMAIL, ADMIN_PASSWORD, "/admin/");
  await setHold(admin, true);
  try {
    const email = uniqueEmail("approval");
    const title = `Approval ${Date.now()}`;
    const signup = await newApi(base);
    await registerApi(signup, base, email);
    await signup.dispose();
    await loginUi(seller, email, USER_PASSWORD, "/u/post-insert/");
    await seller.waitForURL(/\/u\/post-insert\//);
    const ad = await fillNewPostAd(seller, base, { title, held: true });
    await expect(seller.locator("[data-tk=post-success]")).toContainText(/in review/i);
    await shot(seller, "1-posted");
    const status = async () => (await visitor.request.get(`/ad/${ad.slug}/`)).status();
    expect(await status()).toBe(404);

    const card = seller.locator("[data-tk=card]").filter({ hasText: title }).first();
    await seller.goto("/u/account/ads/");
    await expect(card).toContainText("In review");
    await expect(card.locator("[data-tk=review-note]")).toBeVisible();
    await shot(seller, "2-my-ads");

    const openQueue = async () => {
      await admin.goto("/admin/moderation/", { waitUntil: "networkidle" });
      await expect(admin.getByRole("tab", { name: /Waiting for approval/ })).toHaveAttribute("aria-selected", "true");
      await admin.goto(`/admin/moderation/?tab=held&open=${ad.listingId}`, { waitUntil: "networkidle" });
      await expect(admin.locator("[data-tk=review-drawer]")).toBeVisible();
    };
    await openQueue();
    await shot(admin, "3-admin");
    await admin.getByRole("dialog").getByRole("button", { name: "Approve", exact: true }).click();
    await expect.poll(status, { timeout: 20_000 }).toBe(200);
    await seller.goto("/u/account/notifications/");
    await expect(seller.getByText("Your ad is live").first()).toBeVisible();

    // The photo file is gone: every public place shows the Tharkoo picture; the admin says the photo did not load.
    await withLocalDb((db) => db.collection("media_assets").updateMany({ listingId: new ObjectId(ad.listingId) }, { $set: { objectKey: "/uploads/gone.jpg" } }));

    // A change by the owner takes it off the site until it is approved again.
    await seller.goto(`/u/post-insert/?draft=${ad.listingId}&step=5`);
    await expect(seller.locator("[data-tk=step-title]")).toHaveText("Review your changes");
    await expect(seller.getByText(/goes back to In review/)).toBeVisible();
    await seller.goto(`/u/post-insert/?draft=${ad.listingId}&step=2`);
    await expect(seller.locator("#title")).toHaveValue(title);
    await seller.locator("#title").fill(`${title} changed`);
    await seller.locator("[data-tk=go-on]").click();
    await expect.poll(status, { timeout: 20_000 }).toBe(404);
    await openQueue();
    await expect(admin.locator("[data-tk=review-drawer]")).toContainText("Changed after approval");
    await expect(admin.locator("[data-tk=photo-failed]").first()).toBeVisible();
    await shot(admin, "4-admin-changed");
    await admin.getByRole("dialog").getByRole("button", { name: "Approve", exact: true }).click();
    await expect.poll(status, { timeout: 20_000 }).toBe(200);

    await visitor.addInitScript(() => {
      localStorage.setItem("nl-age", "ok");
      localStorage.setItem("nl-cookies", "necessary");
    });
    await visitor.goto(`/ad/${ad.slug}/`);
    const main = visitor.locator(".tkn-gal-img");
    await expect(main).toHaveAttribute("src", PLACEHOLDER);
    await expect.poll(() => main.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
    await shot(visitor, "5-ad-placeholder");
    await visitor.goto("/jobs/mumbai/");
    await expect(visitor.locator('img[src*="ad-photo.webp"]').first()).toBeAttached();
    await visitor.locator('img[src*="ad-photo.webp"]').first().scrollIntoViewIfNeeded();
    await shot(visitor, "6-list-placeholder");
    expect(await visitor.locator("img").evaluateAll((list) => list.filter((node) => (node as HTMLImageElement).complete && !(node as HTMLImageElement).naturalWidth && node.getAttribute("src")).length)).toBe(0);

    // Not approved: the seller sees why, and can send it again.
    await seller.goto(`/u/post-insert/?draft=${ad.listingId}&step=2`);
    await expect(seller.locator("#title")).toHaveValue(/changed/);
    await seller.locator("#title").fill(`${title} once more`);
    await seller.locator("[data-tk=go-on]").click();
    await expect.poll(status, { timeout: 20_000 }).toBe(404);
    await openQueue();
    await admin.getByRole("dialog").getByRole("button", { name: "Reject..." }).click();
    await admin.getByText("Photos do not match the text").click();
    await admin.getByRole("button", { name: "Reject ad", exact: true }).click();
    await expect.poll(async () => (await withLocalDb((db) => db.collection("listings").findOne({ _id: new ObjectId(ad.listingId) })))?.status, { timeout: 20_000 }).toBe("rejected");
    await seller.goto("/u/account/ads/");
    await expect(card.locator("[data-tk=reject-note]")).toContainText("Photos do not match the text");
    await shot(seller, "7-rejected");
    await card.getByRole("link", { name: "Fix and send again" }).click();
    await seller.waitForURL(/draft=/);
    await seller.goto(`/u/post-insert/?draft=${ad.listingId}&step=5`);
    await seller.locator(".tkp-nav button", { hasText: /save|publish/i }).click();
    await expect(seller.locator("[data-tk=post-success]")).toContainText(/in review/i);
    await shot(seller, "8-sent-again");
  } finally {
    await setHold(admin, false);
  }
});
