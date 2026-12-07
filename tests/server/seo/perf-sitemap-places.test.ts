import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateTags } from "@/lib/cache";
import { shardEntries } from "@/lib/seo/sitemaps";
import { Category, Listing, Location, User } from "@/server/models";
import * as shardRoute from "@/app/sitemap/[shard]/route";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

/**
 * Fix B: the categories, cities and districts files read only the places they can list (not every place), and are cached for an hour.
 * The URLs and dates stay what they were: a district is listed when it has a real live ad, with its own date; a state or city keeps its own date.
 */

function resetDbCache() {
  const g = globalThis as { mongoose?: { conn: unknown; promise: unknown } };
  if (g.mongoose) {
    g.mongoose.conn = null;
    g.mongoose.promise = null;
  }
}

beforeAll(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  delete process.env.MONGODB_URI;
  resetDbCache();
  await connectMemoryMongo();
});
afterAll(async () => {
  await disconnectMemoryMongo();
  resetDbCache();
});
beforeEach(async () => {
  await clearMemoryMongo();
  invalidateTags(["site", "categories", "locations", "listings", "feed", "counts"]);
});

const D_STATE = new Date("2026-02-01T00:00:00.000Z");
const D_CITY = new Date("2026-02-02T00:00:00.000Z");
const D_AREA = new Date("2026-02-03T00:00:00.000Z");

async function world() {
  const owner = await User.create({ email: "p@example.test", displayName: "P", passwordHash: "x", roles: ["user"], dateOfBirth: new Date("1990-01-01"), attestedAdultAt: new Date() });
  const jobs = await Category.create({ slug: "jobs", name: "Jobs", enabled: true, order: 0 });
  const state = await Location.create({ type: "state", slug: "gujarat", name: "Gujarat", parentId: null, enabled: true, order: 0 });
  const surat = await Location.create({ type: "city", slug: "surat", name: "Surat", parentId: state._id, enabled: true, order: 0 });
  const adajan = await Location.create({ type: "district", slug: "adajan", name: "Adajan", parentId: surat._id, enabled: true, order: 0 });
  await Location.create({ type: "district", slug: "vesu", name: "Vesu", parentId: surat._id, enabled: true, order: 0 });
  await Location.collection.updateOne({ _id: state._id }, { $set: { updatedAt: D_STATE } });
  await Location.collection.updateOne({ _id: surat._id }, { $set: { updatedAt: D_CITY } });
  await Location.collection.updateOne({ _id: adajan._id }, { $set: { updatedAt: D_AREA } });
  await Listing.create({ ownerId: owner._id, categoryId: jobs._id, stateId: state._id, cityId: surat._id, districtId: adajan._id, title: "Shop role", description: "A description that is long enough.", slug: "shop-role-p2x9", status: "active", seoNoindex: false, publishedAt: new Date("2026-01-01T00:00:00Z"), expiresAt: new Date(Date.now() + 86_400_000) });
  invalidateTags(["locations", "listings"]);
}

describe("fix B: sitemap place files", () => {
  it("lists the district with a real ad (with its own date) and not the empty one", async () => {
    await world();
    const rows = await shardEntries("districts");
    const adajan = rows.find((row) => row.loc.endsWith("/jobs/surat/adajan/"));
    expect(adajan).toBeDefined();
    expect(adajan!.lastmod).toBeDefined();
    expect(new Date(adajan!.lastmod!).getTime()).toBeGreaterThanOrEqual(D_AREA.getTime());
    expect(rows.some((row) => row.loc.endsWith("/jobs/surat/vesu/"))).toBe(false);
  });

  it("the state and city pages keep the dates of their own records", async () => {
    await world();
    const rows = await shardEntries("cities");
    const city = rows.find((row) => row.loc.endsWith("/surat/") && !row.loc.includes("/jobs/"));
    expect(city?.lastmod).toBe(D_CITY.toISOString());
    expect(rows.some((row) => row.loc.endsWith("/jobs/gujarat/"))).toBe(true);
  });

  it("reads only the places it can list", async () => {
    await world();
    const spy = vi.spyOn(Location, "find");
    await shardEntries("districts");
    await shardEntries("cities");
    const filters = spy.mock.calls.map((call) => JSON.stringify(call[0] ?? {}));
    spy.mockRestore();
    expect(filters.some((filter) => filter.includes('"type":{"$in":["state","city","district"]}'))).toBe(false);
  });

  it("is cached for an hour instead of being drawn on every request", () => {
    expect(shardRoute.revalidate).toBe(3600);
    expect((shardRoute as Record<string, unknown>).dynamic).toBeUndefined();
  });
});
