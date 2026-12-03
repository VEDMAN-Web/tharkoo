import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as homeAdsGet } from "@/app/api/home-ads/route";
import { GET as placesGet } from "@/app/api/country-places/route";
import { GET as locationsGet } from "@/app/api/locations/[[...slug]]/route";
import { invalidateTags } from "@/lib/cache";
import { getCitiesFor, getFeed, getStatesFor } from "@/lib/queries";
import { Category, Listing, Location } from "@/server/models";
import { countryFromCookie } from "@/server/locations/chosen-country";
import { cityIdsOfCountry } from "@/server/locations/service";
import { countryPlaces, placesOfCountrySlug } from "@/server/locations/site-country";
import { queryListings } from "@/server/search";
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

async function seed() {
  const category = await Category.create({ slug: "spa-salon", name: "Spa & Salon", enabled: true, order: 0, fields: [], minListingsIndex: 1 });
  const india = await Location.create({ type: "country", slug: "india", name: "India", parentId: null, enabled: true, order: 0, countryCode: "IN" });
  const gujarat = await Location.create({ type: "state", slug: "gujarat", name: "Gujarat", parentId: india._id, enabled: true, order: 0 });
  const surat = await Location.create({ type: "city", slug: "surat", name: "Surat", parentId: gujarat._id, enabled: true, order: 0 });
  const angola = await Location.create({ type: "country", slug: "angola", name: "Angola", parentId: null, enabled: true, order: 1, countryCode: "AO" });
  const luanda = await Location.create({ type: "state", slug: "luanda-province", name: "Luanda", parentId: angola._id, enabled: true, order: 0 });
  const luandaCity = await Location.create({ type: "city", slug: "luanda", name: "Luanda", parentId: luanda._id, enabled: true, order: 0 });
  await Location.create({ type: "country", slug: "nepal", name: "Nepal", parentId: null, enabled: false, order: 2, countryCode: "NP" });
  const make = (slug: string, state: { _id: mongoose.Types.ObjectId }, city: { _id: mongoose.Types.ObjectId }) =>
    Listing.create({
      ownerId: new mongoose.Types.ObjectId(),
      categoryId: category._id,
      stateId: state._id,
      cityId: city._id,
      title: `Ad ${slug}`,
      slug,
      description: "A plain ad.",
      status: "active",
      seoNoindex: false,
      publishedAt: new Date("2026-06-01T00:00:00.000Z"),
    });
  await make("india-one-aaaa1111", gujarat, surat);
  await make("india-two-bbbb2222", gujarat, surat);
  await make("angola-one-cccc3333", luanda, luandaCity);
}

describe("ads by country", () => {
  it("reads the chosen country from the cookie, and ignores India and bad values", () => {
    expect(countryFromCookie("angola")).toBe("angola");
    expect(countryFromCookie("Angola ")).toBe("angola");
    expect(countryFromCookie("india")).toBeNull();
    expect(countryFromCookie(undefined)).toBeNull();
    expect(countryFromCookie("a/../b")).toBeNull();
  });

  it("lists the cities of a country, and none for an unknown or disabled one", async () => {
    await seed();
    expect(await cityIdsOfCountry("angola")).toHaveLength(1);
    expect(await cityIdsOfCountry("india")).toHaveLength(1);
    expect(await cityIdsOfCountry("nepal")).toHaveLength(0);
    expect(await cityIdsOfCountry("nowhere")).toHaveLength(0);
  });

  it("returns only that country's ads, and nothing for a country with none", async () => {
    await seed();
    const angola = await queryListings({ countrySlug: "angola", page: 1, pageSize: 20 });
    expect(angola.legacy.map((row) => row.slug)).toEqual(["angola-one-cccc3333"]);
    const india = await queryListings({ countrySlug: "india", page: 1, pageSize: 20 });
    expect(india.legacy.map((row) => row.slug).sort()).toEqual(["india-one-aaaa1111", "india-two-bbbb2222"]);
    expect((await queryListings({ countrySlug: "nepal", page: 1, pageSize: 20 })).legacy).toHaveLength(0);
    const all = await queryListings({ page: 1, pageSize: 20 });
    expect(all.legacy).toHaveLength(3);
  });

  it("narrows the category feed by country and keeps the old result without one", async () => {
    await seed();
    expect((await getFeed({ categorySlug: "spa-salon", countrySlug: "angola" }, 1)).total).toBe(1);
    expect((await getFeed({ categorySlug: "spa-salon" }, 1)).total).toBe(3);
    // The default country no longer lists the ad that sits in another country's city.
    expect((await getFeed({ categorySlug: "spa-salon", countrySlug: "india" }, 1)).total).toBe(2);
  });

  it("answers the home ads API for a chosen country only", async () => {
    await seed();
    const angola = await homeAdsGet(new Request("http://localhost/api/home-ads?country=angola"));
    const body = (await angola.json()) as { data: { ads: { slug: string }[] } };
    expect(body.data.ads.map((ad) => ad.slug)).toEqual(["angola-one-cccc3333"]);
    const india = await homeAdsGet(new Request("http://localhost/api/home-ads?country=india"));
    expect(((await india.json()) as { data: { ads: unknown[] } }).data.ads).toEqual([]);
    const none = await homeAdsGet(new Request("http://localhost/api/home-ads?country=nepal"));
    expect(((await none.json()) as { data: { ads: unknown[] } }).data.ads).toEqual([]);
  });

  it("sends states and cities only for the default country, and the rest on request", async () => {
    await seed();
    const list = await countryPlaces();
    const india = list.find((row) => row.slug === "india");
    const angola = list.find((row) => row.slug === "angola");
    expect(india?.placesIncluded).toBe(true);
    expect(india?.cities.map((row) => row.slug)).toEqual(["surat"]);
    expect(angola?.placesIncluded).toBe(false);
    expect(angola?.states).toEqual([]);
    expect(angola?.cities).toEqual([]);
    expect((await placesOfCountrySlug("angola"))?.cities.map((row) => row.slug)).toEqual(["luanda"]);
    expect(await placesOfCountrySlug("nepal")).toBeNull();
    const api = await placesGet(new Request("http://localhost/api/country-places?country=angola"));
    const body = (await api.json()) as { data: { states: { slug: string }[]; cities: { slug: string }[] } };
    expect(body.data.states.map((row) => row.slug)).toEqual(["luanda-province"]);
    expect(body.data.cities.map((row) => row.slug)).toEqual(["luanda"]);
    const none = await placesGet(new Request("http://localhost/api/country-places?country=nepal"));
    expect(((await none.json()) as { data: { cities: unknown[] } }).data.cities).toEqual([]);
    const bad = await placesGet(new Request("http://localhost/api/country-places?country=a/b"));
    expect(((await bad.json()) as { data: { cities: unknown[] } }).data.cities).toEqual([]);
  });

  it("lists a page's cities and states for one country, and keeps the place the page is on", async () => {
    await seed();
    expect((await getCitiesFor(null)).map((row) => row.slug)).toEqual(["surat"]);
    expect((await getCitiesFor("angola")).map((row) => row.slug)).toEqual(["luanda"]);
    expect((await getStatesFor("angola")).map((row) => row.slug)).toEqual(["luanda-province"]);
    // A visitor on Angola who opens an Indian city page still sees that city and its state in the lists.
    expect((await getCitiesFor("angola", ["surat"])).map((row) => row.slug).sort()).toEqual(["luanda", "surat"]);
    expect((await getStatesFor("angola", ["gujarat"])).map((row) => row.slug).sort()).toEqual(["gujarat", "luanda-province"]);
    expect(await getCitiesFor("nepal")).toEqual([]);
  });

  it("the places API lists the cities or states of one country when asked, and everything otherwise", async () => {
    await seed();
    const slugs = async (query: string) => {
      const res = await locationsGet(new Request(`http://localhost/api/locations?${query}`));
      return ((await res.json()) as { data: { locations: { slug: string }[] } }).data.locations.map((row) => row.slug).sort();
    };
    expect(await slugs("type=city&country=angola")).toEqual(["luanda"]);
    expect(await slugs("type=city&country=india")).toEqual(["surat"]);
    expect(await slugs("type=state&country=angola")).toEqual(["luanda-province"]);
    expect(await slugs("type=city&country=nepal")).toEqual([]);
    expect(await slugs("type=city&country=nowhere")).toEqual([]);
    expect(await slugs("type=city")).toEqual(["luanda", "surat"]);
    expect(await slugs("type=city&country=angola&q=lu")).toEqual(["luanda"]);
    const bad = await locationsGet(new Request("http://localhost/api/locations?type=city&country=a/b"));
    expect(bad.status).toBe(400);
  });
});
