import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { patchListing, pauseListing, readPublic, resumeListing, submitListing } from "@/server/listings/service";
import { reviewAfterNewMedia } from "@/server/listings/approval";
import { approveListing, rejectListing } from "@/server/moderation/decide";
import { getReviewDetail, listReviewTab } from "@/server/moderation/review";
import { loadNotifications } from "@/server/notifications/feed";
import { postingFeeStatus } from "@/server/billing/posting-fee";
import { Category, Listing, Location, MediaAsset, PromotionOrder, Site, User } from "@/server/models";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

const mod = { email: "mod@example.test", roles: ["moderator"] };
const attest = { adult: true, accurate: true, rights: true } as const;
const HOUR = 3_600_000;
let userId = "";
let categoryId: mongoose.Types.ObjectId;
let cityId: mongoose.Types.ObjectId;

const hold = (on: boolean) => Site.updateOne({ key: "default" }, { $set: { "emergency.holdNewAds": on } }, { upsert: true });
const photo = async () => String((await MediaAsset.create({ ownerId: userId, kind: "image", objectKey: `/uploads/${new mongoose.Types.ObjectId()}.jpg`, status: "cleared", contentType: "image/jpeg" }))._id);

async function draft() {
  const row = await Listing.create({
    ownerId: userId, status: "draft", categoryId, cityId, title: "Used cycle for sale", description: "A well kept cycle, one owner, new tyres",
    contact: { phone: "+919876543210", acceptForm: true }, mediaIds: [await photo()],
  });
  return String(row._id);
}
const at = async (id: string) => (await Listing.findById(id).lean())!;
const submit = (id: string) => submitListing(id, userId, attest, "r");
async function approved() {
  const id = await draft();
  await submit(id);
  await approveListing({ id, ...mod });
  return id;
}

beforeAll(async () => {
  await connectMemoryMongo();
});
beforeEach(async () => {
  await clearMemoryMongo();
  const user = await User.create({ email: "seller@example.test", displayName: "Seller", roles: ["user"], status: "active", attestedAdultAt: new Date(), dateOfBirth: new Date("1990-01-01"), verificationStatus: "approved", createdAt: new Date(Date.now() - 30 * 24 * HOUR) });
  userId = String(user._id);
  categoryId = (await Category.create({ slug: "buy-and-sell", name: "Buy and sell", enabled: true }))._id as mongoose.Types.ObjectId;
  cityId = (await Location.create({ type: "city", slug: "surat", name: "Surat" }))._id as unknown as mongoose.Types.ObjectId;
  await hold(true);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(disconnectMemoryMongo);

describe("H28.2: a new ad waits for approval", () => {
  it("is in review, hidden from everyone else, and goes live only when approved, with its full run", async () => {
    const id = await draft();
    expect(await submit(id)).toMatchObject({ status: "pending" });
    await expect(readPublic(id)).rejects.toThrow();
    expect((await readPublic(id, userId)).status).toBe("pending");
    await Listing.updateOne({ _id: id }, { $set: { expiresAt: new Date(Date.now() - HOUR) } });
    await approveListing({ id, ...mod });
    const row = await at(id);
    expect(row.status).toBe("active");
    expect(row.expiresAt!.getTime()).toBeGreaterThan(Date.now() + HOUR);
    expect(row.review).toMatchObject({ result: "approved" });
    expect((await readPublic(id)).status).toBe("active");
  });

  it("keeps waiting when its owner edits and sends it again, in the same place in the queue", async () => {
    const id = await draft();
    await submit(id);
    const asked = (await at(id)).review!.requestedAt!.getTime();
    await patchListing(id, userId, { stage: "basics", title: "Used cycle, price lowered" }, "r");
    expect(await submit(id)).toMatchObject({ status: "pending" });
    expect((await at(id)).review!.requestedAt!.getTime()).toBe(asked);
  });

  it("goes live at once while the switch is off", async () => {
    await hold(false);
    expect(await submit(await draft())).toMatchObject({ status: "active" });
  });

  it("the form is told that approval is on", async () => {
    expect((await postingFeeStatus(userId)).approval).toBe(true);
    await hold(false);
    expect((await postingFeeStatus(userId)).approval).toBe(false);
  });
});

describe("a live ad cannot be changed behind our back", () => {
  it("goes back to review when its words or photos change, also after the owner saves the edit", async () => {
    const id = await approved();
    await patchListing(id, userId, { stage: "basics", title: "Something else entirely" }, "r");
    expect((await at(id)).status).toBe("pending");
    expect(await submit(id)).toMatchObject({ status: "pending" });
    const detail = await getReviewDetail(["admin"], id);
    expect(detail).toMatchObject({ again: true });
    expect(detail.changes).toContainEqual({ field: "title", before: "Used cycle for sale", after: "Something else entirely" });

    const second = await approved();
    const had = (await at(second)).mediaIds!.map(String);
    await patchListing(second, userId, { stage: "photos", mediaIds: [...had, await photo()] }, "r");
    expect((await at(second)).status).toBe("pending");
  });

  it("stays live when nothing new is shown: same words, a new price or phone, a photo removed", async () => {
    const id = await approved();
    const row = await at(id);
    await patchListing(id, userId, { stage: "basics", title: row.title, description: row.description }, "r");
    await patchListing(id, userId, { stage: "details", price: 900, contact: { phone: "+919876500000", acceptForm: true } }, "r");
    await patchListing(id, userId, { stage: "photos", mediaIds: row.mediaIds!.map(String) }, "r");
    expect(await submit(id)).toMatchObject({ status: "active" });
  });

  it("a new video on a live ad sends it back; on a draft it does nothing", async () => {
    const id = await approved();
    await reviewAfterNewMedia(id, userId, "r");
    expect((await at(id)).status).toBe("pending");
    const other = await draft();
    await reviewAfterNewMedia(other, userId, "r");
    expect((await at(other)).status).toBe("draft");
  });

  it("changed while paused: resuming waits for approval. Not changed: it is live again", async () => {
    const id = await approved();
    await pauseListing(id, userId, "r");
    expect((await resumeListing(id, userId, "r")).status).toBe("active");
    await pauseListing(id, userId, "r");
    await patchListing(id, userId, { stage: "basics", title: "Changed while paused" }, "r");
    expect((await at(id)).status).toBe("paused");
    expect((await resumeListing(id, userId, "r")).status).toBe("pending");
  });

  it("gives back the time it waited, to the ad and to its boost, and never more", async () => {
    const id = await approved();
    const end = new Date(Date.now() + 10 * HOUR);
    await patchListing(id, userId, { stage: "basics", title: "A changed title here" }, "r");
    await Listing.updateOne({ _id: id }, { $set: { expiresAt: end, "review.requestedAt": new Date(Date.now() - 2 * HOUR) } });
    const order = await PromotionOrder.collection.insertOne({ listingId: new mongoose.Types.ObjectId(id), status: "active", startsAt: new Date(), endsAt: end } as never);
    await approveListing({ id, ...mod });
    const near = (value: Date) => expect(Math.abs(value.getTime() - end.getTime() - 2 * HOUR)).toBeLessThan(10_000);
    near((await at(id)).expiresAt!);
    near((await PromotionOrder.collection.findOne({ _id: order.insertedId }))!.endsAt as Date);
  });
});

describe("the answer reaches the seller", () => {
  it("a rejected ad shows why, can be fixed, and always waits again", async () => {
    const id = await draft();
    await submit(id);
    await rejectListing({ id, ...mod, reason: "Photos do not match the text" });
    expect((await at(id)).review).toMatchObject({ result: "rejected", reason: "Photos do not match the text" });
    expect(await loadNotifications(userId)).toContainEqual(expect.objectContaining({ kind: "ads", title: "Your ad was not approved" }));
    await hold(false);
    expect(await submit(id)).toMatchObject({ status: "pending" });
    expect((await at(id)).review?.reason).toBeUndefined();
    await approveListing({ id, ...mod });
    expect(await loadNotifications(userId)).toContainEqual(expect.objectContaining({ kind: "ads", title: "Your ad is live" }));
  });

  it("emails the answer without the ad title, and a mail failure never stops the decision", async () => {
    vi.stubEnv("BREVO_API_KEY", "test");
    const bodies: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      bodies.push(init.body);
      throw new Error("mail is down");
    });
    const id = await draft();
    await submit(id);
    await expect(approveListing({ id, ...mod })).resolves.toMatchObject({ status: "active" });
    expect(bodies.join()).toContain("Your Tharkoo ad is live");
    expect(bodies.join()).not.toContain("Used cycle");
  });

  it("the queue lists the longest waiting first", async () => {
    const first = await draft();
    const second = await draft();
    await submit(second);
    await submit(first);
    const list = await listReviewTab(["admin"], { tab: "held", q: "", page: 1, pageSize: 25 });
    expect(list.rows.map((row) => row.id)).toEqual([second, first]);
  });
});
