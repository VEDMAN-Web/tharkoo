import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { invalidateTags } from "@/lib/cache";
import { Location } from "@/server/models";
import { buildCountryDirectory } from "@/server/locations/countries";
import { childLocations, cities, districts, listLocations, loadLocations, resolveLocations, siblingCities, states } from "@/server/locations/service";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

/** A site with tens of thousands of places (countries, states, cities, districts) must keep answering quickly and correctly. */
const COUNTRIES = 20;
const STATES_PER_COUNTRY = 10;
const CITIES_PER_STATE = 15;
const DISTRICTS_PER_CITY = 11;

function resetDbCache() {
  const globalForMongo = globalThis as { mongoose?: { conn: unknown; promise: unknown } };
  if (globalForMongo.mongoose) {
    globalForMongo.mongoose.conn = null;
    globalForMongo.mongoose.promise = null;
  }
}

let totalPlaces = 0;

beforeAll(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  delete process.env.MONGODB_URI;
  resetDbCache();
  await connectMemoryMongo();
  await clearMemoryMongo();
  invalidateTags(["locations"]);
  const docs: Record<string, unknown>[] = [];
  const add = (type: string, slug: string, name: string, parentId: unknown) => {
    const _id = new mongoose.Types.ObjectId();
    docs.push({ _id, type, slug, name, parentId, enabled: true, order: 0, introHtml: "<p>long text</p>".repeat(20) });
    return _id;
  };
  for (let c = 0; c < COUNTRIES; c += 1) {
    const country = add("country", `country-${c}`, `Country ${c}`, null);
    for (let s = 0; s < STATES_PER_COUNTRY; s += 1) {
      const state = add("state", `state-${c}-${s}`, `State ${c} ${s}`, country);
      for (let t = 0; t < CITIES_PER_STATE; t += 1) {
        const city = add("city", `city-${c}-${s}-${t}`, `City ${c} ${s} ${t}`, state);
        for (let d = 0; d < DISTRICTS_PER_CITY; d += 1) add("district", `area-${c}-${s}-${t}-${d}`, `Area ${c} ${s} ${t} ${d}`, city);
      }
    }
  }
  totalPlaces = docs.length;
  await Location.insertMany(docs, { ordered: false, lean: true } as never);
  invalidateTags(["locations"]);
}, 120_000);

afterAll(async () => {
  await disconnectMemoryMongo();
  resetDbCache();
});

describe("many places", () => {
  it("loads every place but not the long text fields", async () => {
    const rows = await loadLocations();
    expect(rows).toHaveLength(totalPlaces);
    expect(totalPlaces).toBeGreaterThan(30_000);
    expect("introHtml" in rows[0]!).toBe(false);
  });

  it("lists one type or one parent without reading everything again", async () => {
    const countryList = await listLocations({ type: "country" });
    expect(countryList).toHaveLength(COUNTRIES);
    const cityList = await listLocations({ type: "city" });
    expect(cityList).toHaveLength(COUNTRIES * STATES_PER_COUNTRY * CITIES_PER_STATE);
    const stateList = await states();
    expect(stateList).toHaveLength(COUNTRIES * STATES_PER_COUNTRY);

    const state = stateList[0]!;
    const inState = await listLocations({ parentId: state.id });
    expect(inState).toHaveLength(CITIES_PER_STATE);
    expect(inState.every((row) => row.parentId === state.id)).toBe(true);

    const first = await listLocations({ type: "city" });
    first.pop();
    expect(await listLocations({ type: "city" })).toHaveLength(cityList.length);
  });

  it("answers the same lookups as before", async () => {
    const state = (await states()).find((row) => row.slug === "state-3-4")!;
    const sibling = await siblingCities(state.slug);
    expect(sibling).toHaveLength(CITIES_PER_STATE);
    const areas = await districts("city-3-4-5");
    expect(areas).toHaveLength(DISTRICTS_PER_CITY);
    const city = (await cities()).find((row) => row.slug === "city-3-4-5")!;
    expect(city.stateSlug).toBe("state-3-4");
    expect(city.countrySlug).toBe("country-3");
    expect(await childLocations(city.id)).toHaveLength(DISTRICTS_PER_CITY);
    const resolved = await resolveLocations(["country-3", "state-3-4", "city-3-4-5"]);
    expect(resolved?.chain.map((row) => row.slug)).toEqual(["country-3", "state-3-4", "city-3-4-5"]);
    expect(await resolveLocations(["country-3", "state-4-4"])).toBeNull();
  });

  it("answers the city list from the saved answer fast", async () => {
    await listLocations({ type: "city" });
    const started = performance.now();
    for (let i = 0; i < 20; i += 1) await listLocations({ type: "city" });
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it("builds the country directory for tens of thousands of places in reasonable time", async () => {
    const rows = await loadLocations();
    const started = performance.now();
    const directory = buildCountryDirectory(rows as never, new Map());
    expect(performance.now() - started).toBeLessThan(5000);
    expect(directory).toHaveLength(COUNTRIES);
    expect(directory.reduce((sum, country) => sum + country.cities.length, 0)).toBe(COUNTRIES * STATES_PER_COUNTRY * CITIES_PER_STATE);
  });
});
