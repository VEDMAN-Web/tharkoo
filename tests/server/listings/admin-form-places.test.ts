import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadAdFormOptions, loadCountryPlaces } from "@/server/listings/admin-form";
import { Location } from "@/server/models";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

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
});

async function seed() {
  const india = await Location.create({ type: "country", slug: "india", name: "India", countryCode: "IN", order: 0 });
  const gujarat = await Location.create({ type: "state", slug: "gujarat", name: "Gujarat", parentId: india._id });
  const surat = await Location.create({ type: "city", slug: "surat", name: "Surat", parentId: gujarat._id });
  await Location.create({ type: "district", slug: "adajan", name: "Adajan", parentId: surat._id });
  const angola = await Location.create({ type: "country", slug: "angola", name: "Angola", countryCode: "AO", order: 1 });
  const luanda = await Location.create({ type: "state", slug: "luanda-province", name: "Luanda", parentId: angola._id });
  const luandaCity = await Location.create({ type: "city", slug: "luanda", name: "Luanda", parentId: luanda._id });
  await Location.create({ type: "country", slug: "nepal", name: "Nepal", countryCode: "NP", order: 2, enabled: false });
  return { india, angola, luandaCity };
}

const slugs = (places: { type: string; id: string }[], all: { _id: unknown; slug: string }[]) => places.map((place) => all.find((row) => String(row._id) === place.id)?.slug);

describe("the admin ad form places", () => {
  it("holds every enabled country, and the states, cities and districts of the default country only", async () => {
    await seed();
    const options = await loadAdFormOptions();
    const rows = await Location.find({}).select("slug").lean();
    const names = slugs(options.places, rows);
    expect(names).toEqual(expect.arrayContaining(["india", "angola", "gujarat", "surat", "adajan"]));
    expect(names).not.toContain("luanda");
    expect(names).not.toContain("luanda-province");
    expect(names).not.toContain("nepal");
  });

  it("adds the country the ad is already in", async () => {
    const { luandaCity } = await seed();
    const options = await loadAdFormOptions(String(luandaCity._id));
    const rows = await Location.find({}).select("slug").lean();
    const names = slugs(options.places, rows);
    expect(names).toEqual(expect.arrayContaining(["india", "angola", "luanda", "luanda-province", "surat"]));
  });

  it("gives the places of one country when it is chosen, and nothing for an unknown or disabled one", async () => {
    const { angola } = await seed();
    const rows = await Location.find({}).select("slug").lean();
    expect(slugs(await loadCountryPlaces(String(angola._id)), rows).sort()).toEqual(["luanda", "luanda-province"]);
    const nepal = rows.find((row) => row.slug === "nepal")!;
    expect(await loadCountryPlaces(String(nepal._id))).toEqual([]);
    expect(await loadCountryPlaces("not-an-id")).toEqual([]);
    expect(await loadCountryPlaces(String(new mongoose.Types.ObjectId()))).toEqual([]);
  });

  it("stays small when there are tens of thousands of places", async () => {
    const india = await Location.create({ type: "country", slug: "india", name: "India", countryCode: "IN" });
    const docs: Record<string, unknown>[] = [];
    for (let c = 0; c < 60; c += 1) {
      const country = c === 0 ? india : await Location.create({ type: "country", slug: `country-${c}`, name: `Country ${c}`, countryCode: "XX" });
      for (let s = 0; s < 10; s += 1) {
        const state = new mongoose.Types.ObjectId();
        docs.push({ _id: state, type: "state", slug: `state-${c}-${s}`, name: `State ${c} ${s}`, parentId: country._id, enabled: true, order: 0 });
        for (let t = 0; t < 60; t += 1) docs.push({ type: "city", slug: `city-${c}-${s}-${t}`, name: `City ${c} ${s} ${t}`, parentId: state, enabled: true, order: 0 });
      }
    }
    await Location.insertMany(docs, { ordered: false, lean: true } as never);
    expect(await Location.countDocuments()).toBeGreaterThan(36_000);
    const started = performance.now();
    const options = await loadAdFormOptions();
    expect(performance.now() - started).toBeLessThan(5000);
    // 60 countries + India's 10 states and 600 cities, not 36,000 places.
    expect(options.places.length).toBe(60 + 10 + 600);
  }, 120_000);
});
