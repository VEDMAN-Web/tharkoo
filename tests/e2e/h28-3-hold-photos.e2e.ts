import { existsSync, mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { ObjectId } from "mongodb";
import { ADMIN_EMAIL, ADMIN_PASSWORD, expect, hasHorizontalScroll, loginUi, newApi, registerApi, test, uniqueEmail, USER_PASSWORD, withLocalDb } from "./helpers";
import { fillNewPostAd } from "./flows";

test.use({ actionTimeout: 20_000 });

/** H28.3: while ads wait for approval, a new photo is seen by its owner and by staff only. After approval everybody sees it. */

const SHOTS = process.env.H283_SHOTS_DIR ?? "";
/** Any clip over 6 MB, so it goes in more than one piece. Without it the video part is left out. */
const CLIP = process.env.H283_CLIP ?? "";

async function shot(page: Page, name: string) {
  expect(await hasHorizontalScroll(page), `${name}: no sideways scroll`).toBe(false);
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${SHOTS}/${name}-${page.viewportSize()!.width}.png` });
}

test("a new photo and video stay private until the ad is approved", async ({ page: seller, browser, baseURL }) => {
  test.setTimeout(300_000);
  const base = baseURL!;
  const size = { baseURL, viewport: seller.viewportSize() };
  await withLocalDb(async (db) => {
    await db.collection("sites").updateOne({ key: "default" }, { $set: { "emergency.holdNewAds": true } });
    await db.collection("watermark_settings").updateOne({ key: "default" }, { $set: { enabled: false, position: "south_east", opacity: 60 } }, { upsert: true });
  });
  try {
    const email = uniqueEmail("hold");
    const title = `Private photo ${Date.now()}`;
    const signup = await newApi(base);
    await registerApi(signup, base, email);
    await signup.dispose();
    await loginUi(seller, email, USER_PASSWORD, "/u/post-insert/");
    await seller.waitForURL(/\/u\/post-insert\//);
    const redirects: string[] = [];
    seller.on("response", (answer) => {
      if (answer.url().includes("/api/media/") && answer.status() >= 300 && answer.status() < 400) redirects.push(answer.url());
    });
    const ad = await fillNewPostAd(seller, base, { title, held: true });
    const media = async () => (await withLocalDb((db) => db.collection("media_assets").find({ listingId: new ObjectId(ad.listingId), status: "cleared" }).sort({ _id: 1 }).toArray())) ?? [];

    if (CLIP && existsSync(CLIP)) {
      await seller.goto(`/u/post-insert/?draft=${ad.listingId}&step=3`, { waitUntil: "networkidle" });
      await seller.locator("[data-tk=video-input]").first().setInputFiles(CLIP);
      await expect(seller.locator("[data-tk=video-grid] li")).toHaveCount(1, { timeout: 60_000 });
      await expect.poll(async () => (await media()).length, { timeout: 30_000 }).toBe(2);
      await shot(seller, "1-photo-step");
    }
    const waiting = await media();
    for (const row of waiting) expect(row.objectKey).toBe(`held:${row._id}`);
    const addresses = waiting.map((row) => `/api/media/held/${row._id}/`);
    expect(redirects.filter((url) => /\/(local|held)\b/.test(url)), "no upload is sent twice").toEqual([]);

    const seen = (page: Page, src: string) => page.locator(`img[src$="${src}"]`).first();
    const loaded = (page: Page, src: string) => expect.poll(() => seen(page, src).evaluate((node: HTMLImageElement) => node.naturalWidth), { timeout: 20_000 }).toBeGreaterThan(0);
    await seller.goto("/u/account/ads/");
    await seen(seller, addresses[0]).scrollIntoViewIfNeeded();
    await loaded(seller, addresses[0]);
    await shot(seller, "2-my-ads");

    const visitor = await (await browser.newContext(size)).newPage();
    for (const address of addresses) expect((await visitor.request.get(address)).status()).toBe(401);

    const admin = await (await browser.newContext(size)).newPage();
    await loginUi(admin, ADMIN_EMAIL, ADMIN_PASSWORD, "/admin/");
    await admin.goto(`/admin/moderation/?tab=held&open=${ad.listingId}`, { waitUntil: "networkidle" });
    const drawer = admin.locator("[data-tk=review-drawer]");
    await expect(drawer.locator("[data-tk=media-warning]")).toBeVisible();
    await loaded(admin, addresses[0]);
    if (addresses[1]) await expect.poll(() => drawer.locator("video").evaluate((node: HTMLVideoElement) => node.duration), { timeout: 20_000 }).toBeGreaterThan(5);
    await shot(admin, "3-admin");
    await admin.getByRole("dialog").getByRole("button", { name: "Approve", exact: true }).click();
    await expect.poll(async () => (await visitor.request.get(`/ad/${ad.slug}/`)).status(), { timeout: 20_000 }).toBe(200);

    for (const row of await media()) expect(row.objectKey).toMatch(/^\/uploads\//);
    for (const address of addresses) expect((await admin.request.get(address)).status()).toBe(404);
    await visitor.addInitScript(() => {
      localStorage.setItem("nl-age", "ok");
      localStorage.setItem("nl-cookies", "necessary");
    });
    await visitor.goto(`/ad/${ad.slug}/`);
    // The gallery starts with the video when the ad has one, else with the photo.
    if (addresses[1]) await expect.poll(() => visitor.locator(".tkn-gal-video").first().evaluate((node: HTMLVideoElement) => node.videoWidth), { timeout: 20_000 }).toBeGreaterThan(0);
    else await expect.poll(() => visitor.locator(".tkn-gal-img").first().evaluate((node: HTMLImageElement) => node.naturalWidth), { timeout: 20_000 }).toBeGreaterThan(0);
    expect((await visitor.request.get((await media())[0].objectKey as string)).headers()["content-type"]).toContain("image/");
    expect(await visitor.content()).not.toContain("/api/media/held/");
    await shot(visitor, "4-live");
  } finally {
    await withLocalDb((db) => db.collection("sites").updateOne({ key: "default" }, { $set: { "emergency.holdNewAds": false } }));
  }
});
