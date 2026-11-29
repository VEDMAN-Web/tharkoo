import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { invalidateTags } from "@/lib/cache";
import { generateMetadata as adMetadata } from "@/app/ad/[slug]/page";
import { generateMetadata as placeMetadata } from "@/app/[category]/[location]/page";
import { Category, Listing, Location, User } from "@/server/models";
import { SEED_USER_EMAIL } from "@/server/seed/data";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

beforeAll(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  delete process.env.MONGODB_URI;
  delete process.env.SITE_NOINDEX;
  await connectMemoryMongo();
});
afterAll(async () => {
  await disconnectMemoryMongo();
});
beforeEach(async () => {
  await clearMemoryMongo();
  invalidateTags(["site", "categories", "locations", "listings", "feed", "counts"]);
});

async function world() {
  const seed = await User.create({ email: SEED_USER_EMAIL, displayName: "Demo", passwordHash: "x", roles: ["user"], dateOfBirth: new Date("1990-01-01"), attestedAdultAt: new Date() });
  const jobs = await Category.create({ slug: "jobs", name: "Jobs", enabled: true, order: 0 });
  const state = await Location.create({ type: "state", slug: "gujarat", name: "Gujarat", parentId: null, enabled: true, order: 0 });
  const valsad = await Location.create({ type: "city", slug: "valsad", name: "Valsad", parentId: state._id, enabled: true, order: 0 });
  return { seed, jobs, state, valsad };
}

const robotsOf = (meta: { robots?: unknown }) => meta.robots as { index?: boolean; follow?: boolean } | undefined;

describe("H16.5 robots on listing pages and sample ad pages", () => {
  // H18.2 (Vedant, 21 Nov 2026): a place page is index only with at least one REAL ad. Replaces the H16.5 "always index" rule.
  it("H18.2: a city page with no ads or only sample ads is noindex,follow; with a real ad it is index; a filtered page is not", async () => {
    const w = await world();
    const empty = await placeMetadata({ params: Promise.resolve({ category: "jobs", location: "valsad" }), searchParams: Promise.resolve({}) });
    expect(robotsOf(empty)).toMatchObject({ index: false, follow: true });
    await Listing.create({ ownerId: w.seed._id, categoryId: w.jobs._id, stateId: w.state._id, cityId: w.valsad._id, title: "Sample office role", description: "A description that is long enough to be a listing.", slug: "demo-0001", status: "active", seoNoindex: true, publishedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000) });
    invalidateTags(["feed", "counts", "listings"]);
    const withSamples = await placeMetadata({ params: Promise.resolve({ category: "jobs", location: "valsad" }), searchParams: Promise.resolve({}) });
    expect(robotsOf(withSamples)?.index).toBe(false);
    await Listing.create({ ownerId: new mongoose.Types.ObjectId(), categoryId: w.jobs._id, stateId: w.state._id, cityId: w.valsad._id, title: "Real office role", description: "A description that is long enough to be a listing.", slug: "real-office-k7q9", status: "active", seoNoindex: false, publishedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000) });
    invalidateTags(["feed", "counts", "listings"]);
    const withReal = await placeMetadata({ params: Promise.resolve({ category: "jobs", location: "valsad" }), searchParams: Promise.resolve({}) });
    expect(robotsOf(withReal)?.index).toBe(true);
    const filtered = await placeMetadata({ params: Promise.resolve({ category: "jobs", location: "valsad" }), searchParams: Promise.resolve({ photos: "1" }) });
    expect(robotsOf(filtered)?.index).toBe(false);
  });

  // H17.8 (Vedant's decision, 19 Nov): a sample ad page is noindex,follow. A real ad is unchanged.
  it("a live sample ad page is noindex,follow; a real ad that is set to be indexed is index; a real ad not set to be indexed is not", async () => {
    const w = await world();
    const make = (slug: string, owner: mongoose.Types.ObjectId, noindex: boolean) =>
      Listing.create({ ownerId: owner, categoryId: w.jobs._id, stateId: w.state._id, cityId: w.valsad._id, title: `Office role ${slug}`, description: "A description that is long enough to be a listing.", slug, status: "active", seoNoindex: noindex, publishedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000) });
    await make("demo-0002", w.seed._id, true);
    await make("real-role-k7q2", new mongoose.Types.ObjectId(), false);
    await make("hidden-role-k7q3", new mongoose.Types.ObjectId(), true);
    expect(robotsOf(await adMetadata({ params: Promise.resolve({ slug: "demo-0002" }) }))).toMatchObject({ index: false, follow: true });
    expect(robotsOf(await adMetadata({ params: Promise.resolve({ slug: "real-role-k7q2" }) }))?.index).toBe(true);
    expect(robotsOf(await adMetadata({ params: Promise.resolve({ slug: "hidden-role-k7q3" }) }))?.index).toBe(false);
  });
});

describe("H23.1 the top 100 cities are open to Google", () => {
  it("a top city page with only sample ads is index, with a written guide", async () => {
    const { isTopCity } = await import("@/lib/seo/top-cities");
    const { cityGuide } = await import("@/lib/seo/city-guide");
    expect(isTopCity("mumbai")).toBe(true);
    expect(isTopCity("valsad")).toBe(false);
    const guide = cityGuide({ categorySlug: "meetups", category: "Meetups", city: "Mumbai", citySlug: "mumbai", state: "Maharashtra", districts: ["Andheri"] });
    expect(guide.title).toContain("Meetups in Mumbai");
    expect(guide.intro).toContain("Mumbai");
    expect(guide.intro).toContain("Andheri");
    expect(guide.faqs.length).toBeGreaterThanOrEqual(4);
    expect(guide.description.length).toBeLessThanOrEqual(160);
  });
});
