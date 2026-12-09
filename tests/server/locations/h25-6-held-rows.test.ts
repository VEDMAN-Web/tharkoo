import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateTags } from "@/lib/cache";
import { Location } from "@/server/models";
import { forgetHeldLocations, loadLocations } from "@/server/locations/service";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

/** H25.6: the place list is loaded again only when a place really changed, not on every public cache clear. */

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
  forgetHeldLocations();
  invalidateTags(["locations"]);
  await Location.create([
    { type: "country", slug: "india", name: "India", enabled: true, order: 1 },
    { type: "country", slug: "nepal", name: "Nepal", enabled: true, order: 2 },
  ]);
});

describe("the held place list", () => {
  it("is not read again after a public cache clear when no place changed", async () => {
    const first = await loadLocations();
    expect(first.map((row) => row.slug).sort()).toEqual(["india", "nepal"]);
    const find = vi.spyOn(Location, "find");
    invalidateTags(["locations"]);
    const second = await loadLocations();
    expect(second).toBe(first);
    expect(find).not.toHaveBeenCalled();
    find.mockRestore();
  });

  it("is read again when a place is changed, added or removed", async () => {
    await loadLocations();
    await Location.updateOne({ slug: "nepal" }, { $set: { name: "Nepal (NP)" } });
    invalidateTags(["locations"]);
    expect((await loadLocations()).find((row) => row.slug === "nepal")?.name).toBe("Nepal (NP)");

    await Location.create({ type: "country", slug: "bhutan", name: "Bhutan", enabled: true, order: 3 });
    invalidateTags(["locations"]);
    expect((await loadLocations()).map((row) => row.slug)).toContain("bhutan");

    await Location.deleteOne({ slug: "india" });
    invalidateTags(["locations"]);
    expect((await loadLocations()).map((row) => row.slug)).not.toContain("india");
  });
});
