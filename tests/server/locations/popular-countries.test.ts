import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AdminCtx } from "@/server/admin/context";
import { ForbiddenError, ValidationError } from "@/server/http";
import { countryOptionsFrom } from "@/server/locations/country-scope";
import { loadPopularCountries, savePopularCountries } from "@/server/locations/popular";
import type { LocationRow } from "@/server/locations/service";
import { AuditEvent, Location } from "@/server/models";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

const admin: AdminCtx = { actorId: "000000000000000000000091", email: "admin@example.com", roles: ["admin"], requestId: "r-a" };
const support: AdminCtx = { actorId: "000000000000000000000092", email: "sup@example.com", roles: ["support"], requestId: "r-s" };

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
  await Location.create([
    { type: "country", slug: "india", name: "India", countryCode: "IN", order: 0 },
    { type: "country", slug: "nepal", name: "Nepal", countryCode: "NP", order: 1 },
    { type: "country", slug: "angola", name: "Angola", countryCode: "AO", order: 2 },
    { type: "country", slug: "chad", name: "Chad", countryCode: "TD", order: 3, enabled: false },
  ]);
});

const popularSlugs = async () => (await loadPopularCountries()).filter((row) => row.popular).map((row) => row.slug);

describe("popular countries", () => {
  it("counts every enabled country as popular until the admin chooses", () => {
    const rows = [
      { type: "country", slug: "india", name: "India" },
      { type: "country", slug: "nepal", name: "Nepal" },
    ] as LocationRow[];
    expect(countryOptionsFrom(rows).map((row) => row.popular)).toEqual([true, true]);
    const chosen = [
      { type: "country", slug: "india", name: "India" },
      { type: "country", slug: "nepal", name: "Nepal" },
      { type: "country", slug: "angola", name: "Angola", popular: true },
    ] as LocationRow[];
    expect(countryOptionsFrom(chosen).map((row) => `${row.slug}:${row.popular}`)).toEqual(["angola:true", "india:true", "nepal:false"]);
  });

  it("lists only the countries that are on, all popular at first, India locked", async () => {
    const rows = await loadPopularCountries();
    expect(rows.map((row) => row.slug)).toEqual(["india", "nepal", "angola"]);
    expect(rows.every((row) => row.popular)).toBe(true);
    expect(rows.find((row) => row.slug === "india")?.locked).toBe(true);
  });

  it("saves the choice, keeps India, and records an audit entry", async () => {
    await savePopularCountries(admin, ["angola"]);
    expect(await popularSlugs()).toEqual(["india", "angola"]);
    const stored = await Location.find({ type: "country" }).select("slug popular").lean();
    expect(stored.find((row) => row.slug === "nepal")?.popular).toBe(false);
    expect(await AuditEvent.countDocuments({ action: "location.popular" })).toBe(1);
  });

  it("clears the choice so every country that is on is popular again", async () => {
    await savePopularCountries(admin, ["angola"]);
    await savePopularCountries(admin, null);
    expect(await popularSlugs()).toEqual(["india", "nepal", "angola"]);
    const stored = await Location.find({ type: "country" }).select("slug popular").lean();
    expect(stored.some((row) => row.popular !== undefined)).toBe(false);
  });

  it("refuses a country that is off, a bad value, and a person without the right", async () => {
    await expect(savePopularCountries(admin, ["chad"])).rejects.toBeInstanceOf(ValidationError);
    await expect(savePopularCountries(admin, ["nowhere"])).rejects.toBeInstanceOf(ValidationError);
    await expect(savePopularCountries(admin, ["a/b"])).rejects.toBeInstanceOf(ValidationError);
    await expect(savePopularCountries(support, ["angola"])).rejects.toBeInstanceOf(ForbiddenError);
    expect(await popularSlugs()).toEqual(["india", "nepal", "angola"]);
  });
});
