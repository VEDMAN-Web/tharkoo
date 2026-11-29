import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadAdFormOptions } from "@/server/listings/admin-form";
import { Category } from "@/server/models";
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

describe("H22.5 admin create-ad form shows the Age box on people categories", () => {
  it("adds a required Age (18 to 99) when a people category has no age field of its own", async () => {
    await Category.create({ slug: "meet-circle", name: "Meet circle", enabled: true, kind: "people", fields: [{ key: "interest", label: "Interest", type: "text", required: false, order: 0, enabled: true }] });
    const options = await loadAdFormOptions();
    const age = options.categories.find((row) => row.slug === "meet-circle")?.fields.find((field) => field.key === "age");
    expect(age).toMatchObject({ label: "Age", type: "number", required: true, min: 18, max: 99 });
  });

  it("does not add an Age box to a non-people category", async () => {
    await Category.create({ slug: "salon-x", name: "Salon X", enabled: true, kind: "service", fields: [] });
    const options = await loadAdFormOptions();
    expect(options.categories.find((row) => row.slug === "salon-x")?.fields.some((field) => field.key === "age")).toBe(false);
  });
});
