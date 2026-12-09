import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { invalidateTags } from "@/lib/cache";
import { composeHomeAds } from "@/lib/home-ads";
import { getHomeAds } from "@/lib/queries";
import { setHomeSelection } from "@/server/listings/home-selection";
import { AuditEvent, Category, Listing, Location } from "@/server/models";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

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

const admin = { id: "000000000000000000000001", roles: ["admin"] };

async function seed(count: number) {
  const category = await Category.create({ slug: "dating", name: "Dating", enabled: true, order: 0, fields: [], minListingsIndex: 1 });
  const state = await Location.create({ type: "state", slug: "maharashtra", name: "Maharashtra", parentId: null, enabled: true, order: 0 });
  const city = await Location.create({ type: "city", slug: "pune", name: "Pune", parentId: state._id, enabled: true, order: 0 });
  const made = [];
  for (let index = 0; index < count; index += 1) {
    made.push(
      await Listing.create({
        ownerId: new mongoose.Types.ObjectId(),
        categoryId: category._id,
        stateId: state._id,
        cityId: city._id,
        title: `Ad number ${index}`,
        slug: `ad-${index}-aaaa${1000 + index}`,
        description: "A plain ad.",
        status: "active",
        seoNoindex: false,
        publishedAt: new Date(Date.UTC(2026, 5, 1, index)),
      }),
    );
  }
  return made;
}

const ids = (rows: { slug?: string }[]) => rows.map((row) => row.slug);

describe("composeHomeAds", () => {
  it("puts the chosen ads first in the chosen order, fills with the rest, and never repeats", () => {
    const row = (slug: string) => ({ slug });
    const result = composeHomeAds(["b", "a"], [row("a"), row("b")], [row("a"), row("c"), row("b"), row("d")], 3);
    expect(ids(result)).toEqual(["b", "a", "c"]);
  });

  it("ignores a chosen slug that is no longer listed", () => {
    const row = (slug: string) => ({ slug });
    expect(ids(composeHomeAds(["gone", "a"], [row("a")], [row("c")], 8))).toEqual(["a", "c"]);
  });
});

describe("getHomeAds", () => {
  // H25.7: the home page shows only the admin's chosen ads; new ads never fill it.
  it("shows no ads when nothing is chosen (new ads do not fill the home page)", async () => {
    await seed(10);
    expect(await getHomeAds(8)).toHaveLength(0);
  });

  it("shows only the chosen ads, in the admin's order", async () => {
    const made = await seed(10);
    await setHomeSelection({ listingId: String(made[0]._id), show: true, order: 2, actor: admin, requestId: "r1" });
    await setHomeSelection({ listingId: String(made[3]._id), show: true, order: 1, actor: admin, requestId: "r2" });
    expect(ids(await getHomeAds(8))).toEqual([made[3].slug, made[0].slug]);
  });

  it("keeps a chosen ad after it expires, but not after it is removed", async () => {
    const made = await seed(3);
    await setHomeSelection({ listingId: String(made[0]._id), show: true, order: 1, actor: admin, requestId: "r1" });
    await setHomeSelection({ listingId: String(made[1]._id), show: true, order: 2, actor: admin, requestId: "r2" });
    await setHomeSelection({ listingId: String(made[2]._id), show: true, order: 3, actor: admin, requestId: "r3" });
    await Listing.updateOne({ _id: made[0]._id }, { $set: { expiresAt: new Date(Date.now() - 60_000) } });
    await Listing.updateOne({ _id: made[1]._id }, { $set: { status: "expired" } });
    await Listing.updateOne({ _id: made[2]._id }, { $set: { status: "removed" } });
    invalidateTags(["feed", "listings"]);
    expect(ids(await getHomeAds(8))).toEqual([made[0].slug, made[1].slug]);
  });

  it("leaves out a chosen ad that is hidden", async () => {
    const made = await seed(3);
    await setHomeSelection({ listingId: String(made[0]._id), show: true, order: 0, actor: admin, requestId: "r1" });
    await Listing.updateOne({ _id: made[0]._id }, { $set: { feedHidden: true } });
    invalidateTags(["feed", "listings"]);
    expect(ids(await getHomeAds(8))).not.toContain(made[0].slug);
  });
});

describe("setHomeSelection", () => {
  it("is for admins only, checks the order, and writes an audit row", async () => {
    const made = await seed(1);
    const listingId = String(made[0]._id);
    await expect(setHomeSelection({ listingId, show: true, order: 1, actor: { id: admin.id, roles: ["support"] }, requestId: "r" })).rejects.toThrow(/admin/);
    await expect(setHomeSelection({ listingId, show: true, order: -1, actor: admin, requestId: "r" })).rejects.toThrow(/order/);
    await expect(setHomeSelection({ listingId: "nope", show: true, order: 1, actor: admin, requestId: "r" })).rejects.toThrow(/not found/i);
    await setHomeSelection({ listingId, show: true, order: 5, actor: admin, requestId: "r3" });
    const row = await Listing.findById(listingId).lean();
    expect(row?.homeShow).toBe(true);
    expect(row?.homeOrder).toBe(5);
    const events = await AuditEvent.find({ action: "ad.home.update" }).lean();
    expect(events).toHaveLength(1);
  });
});
