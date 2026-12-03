import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateTags } from "@/lib/cache";
import type { AdminCtx } from "@/server/admin/context";
import { shownCountsFor } from "@/server/analytics/counts";
import { recordAdEvents } from "@/server/analytics/record";
import { invalidateViewsSettings, readViewsSettings, saveViewsSettings } from "@/server/analytics/views-settings";
import { adCountsFor, setAdAmount, setAdAutoOff, setAdCounts } from "@/server/listings/ad-counts";
import { AdCounter } from "@/server/models/ad-event";
import { AuditEvent, Category, Listing, Location } from "@/server/models";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 3, 0, 0, 0);
const admin: AdminCtx = { actorId: "000000000000000000000091", email: "admin@example.com", roles: ["admin"], requestId: "r-a" };
const adminActor = { id: "000000000000000000000091", roles: ["admin"] };
const support: AdminCtx = { actorId: "000000000000000000000092", email: "sup@example.com", roles: ["support"], requestId: "r-s" };

const at = (minutes: number) => vi.setSystemTime(T0 + minutes * MIN);

beforeAll(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  delete process.env.MONGODB_URI;
  await connectMemoryMongo();
  await AuditEvent.init();
});
afterAll(async () => {
  await disconnectMemoryMongo();
});
beforeEach(async () => {
  await clearMemoryMongo();
  invalidateTags(["counts", "listings", "feed"]);
  invalidateViewsSettings();
  vi.useFakeTimers({ toFake: ["Date"] });
  at(-2000);
});
afterEach(() => {
  vi.useRealTimers();
});

async function seed() {
  const category = await Category.create({ slug: "spa", name: "Spa", enabled: true, order: 0, fields: [], minListingsIndex: 1 });
  const state = await Location.create({ type: "state", slug: "goa", name: "Goa", parentId: null, enabled: true, order: 0 });
  const city = await Location.create({ type: "city", slug: "panaji", name: "Panaji", parentId: state._id, enabled: true, order: 0 });
  const ad = await Listing.create({
    ownerId: new mongoose.Types.ObjectId(),
    categoryId: category._id,
    stateId: state._id,
    cityId: city._id,
    title: "Haircut and styling",
    slug: "haircut-and-styling-aaaa1111",
    description: "A plain ad.",
    status: "active",
    seoNoindex: false,
    publishedAt: new Date(T0 - 1000 * MIN),
  });
  return ad;
}

const shownOf = async (slug: string) => (await shownCountsFor([slug]))[slug];
const visit = (slug: string, who: string) => recordAdEvents([{ slug, type: "view" }, { slug, type: "click" }], { visitorKey: who, isStaff: false, isBot: false });

describe("auto increase of the shown views and clicks", () => {
  it("changes nothing until an admin has saved the settings once", async () => {
    const ad = await seed();
    at(500);
    expect(await shownOf(ad.slug!)).toEqual({ views: 0, clicks: 0 });
    expect((await readViewsSettings()).on).toBe(true);
    expect((await readViewsSettings()).startedAt).toBeNull();
  });

  it("adds 1 to 10 views and clicks every interval once the settings are saved", async () => {
    const ad = await seed();
    at(0);
    await saveViewsSettings(admin, { on: true, intervalMin: 50 });
    at(49);
    expect(await shownOf(ad.slug!)).toEqual({ views: 0, clicks: 0 });
    at(500);
    const after10 = (await shownOf(ad.slug!))!;
    expect(after10.views).toBeGreaterThanOrEqual(10);
    expect(after10.views).toBeLessThanOrEqual(100);
    expect(after10.clicks).toBeGreaterThanOrEqual(0);
    expect(after10.clicks).toBeLessThan(after10.views);
    at(550);
    const after11 = (await shownOf(ad.slug!))!;
    expect(after11.views).toBeGreaterThan(after10.views);
    // The same minute gives the same number: a refresh never changes it.
    expect(await shownOf(ad.slug!)).toEqual(after11);
  });

  it("an empty interval means 60 minutes", async () => {
    const ad = await seed();
    at(0);
    const saved = await saveViewsSettings(admin, { on: true, intervalMin: null });
    expect(saved.intervalMin).toBe(60);
    at(119);
    expect((await shownOf(ad.slug!))!.views).toBeGreaterThan(0);
    at(59);
    expect(await shownOf(ad.slug!)).toEqual({ views: 0, clicks: 0 });
  });

  it("a paused ad stops, and carries on from where it stopped when it is turned on again (every way to change the status)", async () => {
    const ad = await seed();
    at(0);
    await saveViewsSettings(admin, { on: true, intervalMin: 50 });
    at(500);
    const frozen = (await shownOf(ad.slug!))!;
    // 1) Pause with an update.
    await Listing.updateOne({ _id: ad._id }, { $set: { status: "paused" } });
    at(5000);
    expect(await shownOf(ad.slug!)).toEqual(frozen);
    // Resume with a bulk update.
    await Listing.updateMany({ _id: { $in: [ad._id] } }, { $set: { status: "active" } });
    expect(await shownOf(ad.slug!)).toEqual(frozen);
    at(5100);
    const moved = (await shownOf(ad.slug!))!;
    expect(moved.views).toBeGreaterThan(frozen.views);
    // 2) Pause and resume with a save of the document.
    const doc = await Listing.findById(ad._id);
    doc!.status = "paused";
    await doc!.save();
    at(9000);
    expect(await shownOf(ad.slug!)).toEqual(moved);
    const again = await Listing.findById(ad._id);
    again!.status = "active";
    await again!.save();
    expect(await shownOf(ad.slug!)).toEqual(moved);
    at(9050);
    expect((await shownOf(ad.slug!))!.views).toBeGreaterThan(moved.views);
    // 3) Pause with findOneAndUpdate.
    await Listing.findOneAndUpdate({ _id: ad._id }, { $set: { status: "expired" } });
    const stopped = (await shownOf(ad.slug!))!;
    at(20000);
    expect(await shownOf(ad.slug!)).toEqual(stopped);
  });

  it("the ad's own switch stops and resumes that ad only", async () => {
    const ad = await seed();
    const other = await Listing.create({
      ownerId: new mongoose.Types.ObjectId(),
      categoryId: ad.categoryId,
      stateId: ad.stateId,
      cityId: ad.cityId,
      title: "Another ad",
      slug: "another-ad-bbbb2222",
      description: "A plain ad.",
      status: "active",
      seoNoindex: false,
      publishedAt: new Date(T0 - 1000 * MIN),
    });
    at(0);
    await saveViewsSettings(admin, { on: true, intervalMin: 50 });
    at(500);
    const before = (await shownOf(ad.slug!))!;
    await setAdAutoOff({ listingId: String(ad._id), off: true, actor: adminActor, requestId: "r1" });
    at(3000);
    expect(await shownOf(ad.slug!)).toEqual(before);
    expect((await shownOf(other.slug!))!.views).toBeGreaterThan(before.views);
    expect((await adCountsFor(String(ad._id))).autoOff).toBe(true);
    await setAdAutoOff({ listingId: String(ad._id), off: false, actor: adminActor, requestId: "r2" });
    expect(await shownOf(ad.slug!)).toEqual(before);
    at(3100);
    expect((await shownOf(ad.slug!))!.views).toBeGreaterThan(before.views);
    expect(await AuditEvent.countDocuments({ action: "ad.counts.auto" })).toBe(2);
  });

  it("the overall switch freezes every number (new real views too) and they carry on when it is turned on", async () => {
    const ad = await seed();
    at(0);
    await saveViewsSettings(admin, { on: true, intervalMin: 50 });
    at(500);
    await visit(ad.slug!, "visitor-1");
    const before = (await shownOf(ad.slug!))!;
    await saveViewsSettings(admin, { on: false, intervalMin: 50 });
    at(3000);
    await visit(ad.slug!, "visitor-2");
    await visit(ad.slug!, "visitor-3");
    expect(await shownOf(ad.slug!)).toEqual(before);
    // The real count still went up: the seller statistics stay true.
    const real = await AdCounter.findOne({ listingId: ad._id }).lean();
    expect(real?.realViews).toBe(3);
    await saveViewsSettings(admin, { on: true, intervalMin: 50 });
    expect(await shownOf(ad.slug!)).toEqual(before);
    at(3100);
    const after = (await shownOf(ad.slug!))!;
    expect(after.views).toBeGreaterThan(before.views);
    await visit(ad.slug!, "visitor-4");
    expect((await shownOf(ad.slug!))!.clicks).toBe(after.clicks + 1);
  });

  it("an ad with its own switch off does not count new real views in the shown number either", async () => {
    const ad = await seed();
    at(0);
    await saveViewsSettings(admin, { on: true, intervalMin: 50 });
    at(500);
    await setAdAutoOff({ listingId: String(ad._id), off: true, actor: adminActor, requestId: "r1" });
    const before = (await shownOf(ad.slug!))!;
    await visit(ad.slug!, "visitor-1");
    expect(await shownOf(ad.slug!)).toEqual(before);
    expect((await AdCounter.findOne({ listingId: ad._id }).lean())?.realViews).toBe(1);
  });

  it("a number set by an admin is exact, and auto and real views go on from it", async () => {
    const ad = await seed();
    at(0);
    await saveViewsSettings(admin, { on: true, intervalMin: 50 });
    at(500);
    await setAdCounts({ listingId: String(ad._id), views: 65, clicks: 20, actor: adminActor, requestId: "r1" });
    expect(await shownOf(ad.slug!)).toEqual({ views: 65, clicks: 20 });
    await visit(ad.slug!, "visitor-1");
    expect(await shownOf(ad.slug!)).toEqual({ views: 66, clicks: 21 });
    at(600);
    const later = (await shownOf(ad.slug!))!;
    expect(later.views).toBeGreaterThan(66);
  });

  it("only an admin can change the settings or an ad's switch", async () => {
    const ad = await seed();
    await expect(saveViewsSettings(support, { on: false, intervalMin: 50 })).rejects.toThrow();
    await expect(setAdAutoOff({ listingId: String(ad._id), off: true, actor: { id: "x", roles: ["support"] }, requestId: "r" })).rejects.toThrow();
    await expect(saveViewsSettings(admin, { on: true, intervalMin: 0.5 })).rejects.toThrow();
    expect((await readViewsSettings()).startedAt).toBeNull();
  });

  it("a fixed amount per step for one ad: exact steps, no jump when it is changed, and pause still carries on", async () => {
    const ad = await seed();
    at(0);
    await saveViewsSettings(admin, { on: true, intervalMin: 50 });
    at(500);
    const random = (await shownOf(ad.slug!))!;
    await setAdAmount({ listingId: String(ad._id), viewsPerStep: 5, clicksPerStep: 2, actor: adminActor, requestId: "r1" });
    expect(await shownOf(ad.slug!)).toEqual(random);
    at(600);
    expect(await shownOf(ad.slug!)).toEqual({ views: random.views + 10, clicks: random.clicks + 4 });
    const view = await adCountsFor(String(ad._id));
    expect(view.viewsPerStep).toBe(5);
    expect(view.clicksPerStep).toBe(2);
    // Pause and resume: carries on from where it stopped, still 5 and 2 per step.
    await Listing.updateOne({ _id: ad._id }, { $set: { status: "paused" } });
    at(9000);
    expect(await shownOf(ad.slug!)).toEqual({ views: random.views + 10, clicks: random.clicks + 4 });
    await Listing.updateOne({ _id: ad._id }, { $set: { status: "active" } });
    at(9100);
    expect(await shownOf(ad.slug!)).toEqual({ views: random.views + 20, clicks: random.clicks + 8 });
    // Back to random: no jump.
    await setAdAmount({ listingId: String(ad._id), viewsPerStep: null, clicksPerStep: null, actor: adminActor, requestId: "r2" });
    expect(await shownOf(ad.slug!)).toEqual({ views: random.views + 20, clicks: random.clicks + 8 });
    expect((await adCountsFor(String(ad._id))).viewsPerStep).toBeNull();
    expect(await AuditEvent.countDocuments({ action: "ad.counts.amount" })).toBe(2);
  });

  it("only an admin can set the amount, and it must be a whole number", async () => {
    const ad = await seed();
    await expect(setAdAmount({ listingId: String(ad._id), viewsPerStep: 5, clicksPerStep: 2, actor: { id: "x", roles: ["support"] }, requestId: "r" })).rejects.toThrow();
    await expect(setAdAmount({ listingId: String(ad._id), viewsPerStep: 2.5, clicksPerStep: null, actor: adminActor, requestId: "r" })).rejects.toThrow();
    await expect(setAdAmount({ listingId: String(ad._id), viewsPerStep: -1, clicksPerStep: null, actor: adminActor, requestId: "r" })).rejects.toThrow();
  });

  it("views stay above clicks on every card: set by hand, from real visits and from the automatic increase", async () => {
    const ad = await seed();
    // By hand: clicks must be fewer than views.
    await expect(setAdCounts({ listingId: String(ad._id), views: 5, clicks: 5, actor: adminActor, requestId: "r1" })).rejects.toThrow(/more than clicks/);
    await expect(setAdCounts({ listingId: String(ad._id), views: 5, clicks: 9, actor: adminActor, requestId: "r2" })).rejects.toThrow(/more than clicks/);
    await expect(setAdCounts({ listingId: String(ad._id), views: 0, clicks: 1, actor: adminActor, requestId: "r3" })).rejects.toThrow(/more than clicks/);
    await setAdCounts({ listingId: String(ad._id), views: 65, clicks: 20, actor: adminActor, requestId: "r4" });
    expect(await shownOf(ad.slug!)).toEqual({ views: 65, clicks: 20 });
    // A click that arrives with no counted view on that ad is not shown above the views.
    await clearMemoryMongo();
    const lone = await seed();
    await recordAdEvents([{ slug: lone.slug!, type: "click" }], { visitorKey: "visitor-click-only", isStaff: false, isBot: false });
    expect(await shownOf(lone.slug!)).toEqual({ views: 0, clicks: 0 });
    // Automatic: after many steps clicks are still fewer than views.
    at(0);
    await saveViewsSettings(admin, { on: true, intervalMin: 50 });
    for (const m of [60, 600, 6000, 60000]) {
      at(m);
      const now = (await shownOf(lone.slug!))!;
      expect(now.clicks).toBeLessThan(now.views);
    }
  });

  it("a fixed number of clicks per step needs a fixed number of views per step that is more", async () => {
    const ad = await seed();
    const set = (viewsPerStep: number | null, clicksPerStep: number | null) => setAdAmount({ listingId: String(ad._id), viewsPerStep, clicksPerStep, actor: adminActor, requestId: "r" });
    await expect(set(5, 5)).rejects.toThrow(/fewer than views/);
    await expect(set(2, 7)).rejects.toThrow(/fewer than views/);
    await expect(set(null, 3)).rejects.toThrow(/fewer than views/);
    await expect(set(5, 2)).resolves.toBeTruthy();
    await expect(set(5, null)).resolves.toBeTruthy();
    await expect(set(null, null)).resolves.toBeTruthy();
    await expect(set(0, 0)).resolves.toBeTruthy();
  });
});
