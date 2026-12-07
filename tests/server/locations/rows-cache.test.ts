import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import mongoose, { Types } from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn(), unstable_cache: (fn: () => unknown) => fn }));

import { invalidateTags, refreshPublicCache } from "@/lib/cache";
import { ROWS_STALE_MS, ROWS_TTL_MS, cachedLocationRows, resetLocationRowsForTests } from "@/server/locations/rows-cache";
import { loadLocations } from "@/server/locations/service";
import { Location } from "@/server/models";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

/** Fix A: the place list is kept for hours, served stale while it refreshes, survives a restart on disk, and only a Location write clears it. */

type Row = { _id: Types.ObjectId; parentId: Types.ObjectId | null; type: string; slug: string; name: string };
const row = (slug: string, parent: Types.ObjectId | null = null): Row => ({ _id: new Types.ObjectId(), parentId: parent, type: "city", slug, name: slug });
const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("the place rows cache", () => {
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "tk-rows-"));
    process.env.LOCATIONS_SNAPSHOT_PATH = "off";
    resetLocationRowsForTests();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.LOCATIONS_SNAPSHOT_PATH;
    rmSync(dir, { recursive: true, force: true });
  });

  it("loads once and answers from memory while fresh", async () => {
    const load = vi.fn(async () => [row("mumbai")]);
    await cachedLocationRows(load);
    await cachedLocationRows(load);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("an ordinary admin save does not clear it; a Location save or the locations tag does", async () => {
    const load = vi.fn(async () => [row("pune")]);
    await cachedLocationRows(load);
    await refreshPublicCache("test");
    await cachedLocationRows(load);
    expect(load).toHaveBeenCalledTimes(1);
    await refreshPublicCache("test", { locations: true });
    await cachedLocationRows(load);
    expect(load).toHaveBeenCalledTimes(2);
    invalidateTags(["locations"]);
    await cachedLocationRows(load);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("past its time it answers at once with the old list and refreshes once in the background", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const first = [row("delhi")];
    const second = [row("delhi-new")];
    const load = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    expect(await cachedLocationRows(load)).toBe(first);
    vi.setSystemTime(Date.now() + ROWS_TTL_MS + 1000);
    expect(await cachedLocationRows(load)).toBe(first);
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(await cachedLocationRows(load)).toBe(second);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("past the stale window it waits for a fresh list", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const load = vi.fn().mockResolvedValueOnce([row("a")]).mockResolvedValueOnce([row("b")]);
    await cachedLocationRows(load);
    vi.setSystemTime(Date.now() + ROWS_TTL_MS + ROWS_STALE_MS + 1000);
    const rows = await cachedLocationRows(load);
    expect(rows[0]?.slug).toBe("b");
  });

  it("a restarted server starts from the disk copy, with real ObjectIds, and refreshes in the background", async () => {
    const file = path.join(dir, "rows.json");
    process.env.LOCATIONS_SNAPSHOT_PATH = file;
    const parent = new Types.ObjectId();
    const saved = [row("chennai", parent)];
    await cachedLocationRows(async () => saved);
    await flush();
    expect(existsSync(file)).toBe(true);

    resetLocationRowsForTests();
    const never = vi.fn(async () => {
      throw new Error("Mongo is slow");
    });
    const rows = await cachedLocationRows(never);
    expect(rows.map((item) => item.slug)).toEqual(["chennai"]);
    expect(rows[0]?._id).toBeInstanceOf(Types.ObjectId);
    expect(String(rows[0]?._id)).toBe(String(saved[0]!._id));
    expect(String(rows[0]?.parentId)).toBe(String(parent));
    expect(never).not.toHaveBeenCalled();
  });

  it("a Location write removes the disk copy so it is never served again", async () => {
    const file = path.join(dir, "rows.json");
    process.env.LOCATIONS_SNAPSHOT_PATH = file;
    await cachedLocationRows(async () => [row("goa")]);
    await flush();
    expect(existsSync(file)).toBe(true);
    invalidateTags(["locations"]);
    await flush();
    expect(existsSync(file)).toBe(false);
  });
});

describe("Location writes clear the list (model hooks)", () => {
  beforeAll(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    delete process.env.MONGODB_URI;
    await connectMemoryMongo();
    await Location.init();
  });
  afterAll(async () => {
    await disconnectMemoryMongo();
  });
  beforeEach(async () => {
    process.env.LOCATIONS_SNAPSHOT_PATH = "off";
    await clearMemoryMongo();
    resetLocationRowsForTests();
  });

  it("create, update, delete, insertMany and bulkWrite are seen at once", async () => {
    const slugs = async () => (await loadLocations()).map((item) => item.slug).sort();
    expect(await slugs()).toEqual([]);
    const created = await Location.create({ type: "country", slug: "india", name: "India" });
    expect(await slugs()).toEqual(["india"]);
    await Location.updateOne({ _id: created._id }, { $set: { slug: "bharat" } });
    expect(await slugs()).toEqual(["bharat"]);
    await Location.insertMany([{ type: "state", slug: "goa", name: "Goa", parentId: created._id }]);
    expect(await slugs()).toEqual(["bharat", "goa"]);
    await Location.bulkWrite([{ updateOne: { filter: { slug: "goa" }, update: { $set: { slug: "goa-state" } } } }]);
    expect(await slugs()).toEqual(["bharat", "goa-state"]);
    const doc = await Location.findOne({ slug: "goa-state" });
    doc!.name = "Goa State";
    doc!.slug = "goa-2";
    await doc!.save();
    expect(await slugs()).toEqual(["bharat", "goa-2"]);
    await Location.findOneAndDelete({ slug: "goa-2" });
    expect(await slugs()).toEqual(["bharat"]);
    await Location.deleteMany({});
    expect(await slugs()).toEqual([]);
  });

  it("other models' writes do not reload it", async () => {
    await Location.create({ type: "country", slug: "india", name: "India" });
    const first = await loadLocations();
    await refreshPublicCache("test");
    expect(await loadLocations()).toBe(first);
  });
});
