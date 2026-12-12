import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateTags } from "@/lib/cache";
import { Category, Listing, Location } from "@/server/models";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

/** H25.8: a live ad announces its own address and the indexable category, city and area pages it fills; a daily catch-up resends. */

const sent = vi.hoisted(() => ({ queued: [] as string[], posted: [] as string[], off: new Set<string>() }));
vi.mock("@/server/indexnow/ping", () => ({
  queueIndexNow: (paths: string[]) => sent.queued.push(...paths),
  postIndexNow: async (urls: string[]) => {
    sent.posted.push(...urls);
    return { sent: true, count: urls.length };
  },
}));
vi.mock("@/server/seo/explain", () => ({
  explainUrl: async (path: string) => ({ indexable: !sent.off.has(path), reasons: [], editor: { label: "", href: "" } }),
}));

const { announceLiveAd, announceRecentPages } = await import("@/server/indexnow/hubs");

beforeAll(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  delete process.env.MONGODB_URI;
  await connectMemoryMongo();
});
afterAll(async () => {
  await disconnectMemoryMongo();
});
beforeEach(async () => {
  await clearMemoryMongo();
  invalidateTags(["site", "categories", "locations", "listings", "feed"]);
  sent.queued.length = 0;
  sent.posted.length = 0;
  sent.off.clear();
});

async function seed(publishedAt = new Date()) {
  const category = await Category.create({ slug: "spa", name: "Spa & Salon", enabled: true, order: 0, fields: [] });
  const state = await Location.create({ type: "state", slug: "maharashtra", name: "Maharashtra", parentId: null, enabled: true, order: 0 });
  const city = await Location.create({ type: "city", slug: "pune", name: "Pune", parentId: state._id, enabled: true, order: 0 });
  const ad = await Listing.create({
    ownerId: new mongoose.Types.ObjectId(),
    categoryId: category._id,
    stateId: state._id,
    cityId: city._id,
    title: "Calm day spa",
    slug: "calm-day-spa",
    code: "ab12c",
    description: "A plain ad.",
    status: "active",
    seoNoindex: false,
    publishedAt,
    expiresAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
  });
  return { category, city, ad };
}

describe("a live ad announces itself", () => {
  it("sends its own address and its category and city pages", async () => {
    const { ad } = await seed();
    await announceLiveAd({ _id: ad._id, slug: ad.slug, title: ad.title, code: ad.code, status: "active", categoryId: ad.categoryId, cityId: ad.cityId }, "spa");
    expect(sent.queued).toEqual(expect.arrayContaining(["/spa/pune/calm-day-spa-ab12c/", "/spa/", "/spa/pune/"]));
    expect(sent.queued).not.toContain("/");
  });

  it("leaves out a page switched off in the indexing rules; an ad that is not live sends only its own address", async () => {
    const { ad } = await seed();
    sent.off.add("/spa/pune/");
    await announceLiveAd({ _id: ad._id, slug: ad.slug, title: ad.title, code: ad.code, status: "active", categoryId: ad.categoryId, cityId: ad.cityId }, "spa");
    expect(sent.queued).toContain("/spa/");
    expect(sent.queued).not.toContain("/spa/pune/");
    sent.queued.length = 0;
    await announceLiveAd({ _id: ad._id, slug: ad.slug, title: ad.title, code: ad.code, status: "pending", categoryId: ad.categoryId, cityId: ad.cityId }, "spa");
    expect(sent.queued).toEqual(["/spa/pune/calm-day-spa-ab12c/"]);
  });
});

describe("the daily catch-up", () => {
  it("resends yesterday's ads, the pages they fill and new categories, not older ones", async () => {
    const { ad } = await seed();
    await Category.create({ slug: "meet-people", name: "Meet People", enabled: true, order: 1, fields: [] });
    const old = await Listing.create({
      ownerId: new mongoose.Types.ObjectId(),
      categoryId: ad.categoryId,
      cityId: ad.cityId,
      title: "Old ad",
      slug: "old-ad",
      code: "zz99z",
      description: "Old.",
      status: "active",
      seoNoindex: false,
      publishedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    await Listing.collection.updateOne({ _id: old._id }, { $set: { updatedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000) } });
    const result = await announceRecentPages();
    expect(result.sent).toBe(true);
    const joined = sent.posted.join(" ");
    expect(joined).toContain("/spa/pune/calm-day-spa-ab12c/");
    expect(joined).toContain("/spa/pune/");
    expect(joined).toContain("/meet-people/");
    expect(joined).not.toContain("old-ad");
  });
});
