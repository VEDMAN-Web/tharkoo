import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AdminCtx } from "@/server/admin/context";
import { cleanLine } from "@/server/content/ad-stories/build";
import { whyNotStory } from "@/server/content/ad-stories/check";
import { AdStory, DRAFTS_PER_RUN, runAdStories } from "@/server/content/ad-stories/run";
import { readAdStories, saveAdStories } from "@/server/content/ad-stories/setting";
import { AuditEvent, BannedWord, BlogPost, Category, Listing, Location } from "@/server/models";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

/** H26.1: a new, ordinary ad becomes a blog DRAFT. Older ads, personals and doubtful wording never do, and a post never outlives its ad. */

const admin: AdminCtx = { actorId: "000000000000000000000091", email: "admin@example.com", roles: ["admin"], requestId: "r-a" };
const support: AdminCtx = { actorId: "000000000000000000000092", email: "s@example.com", roles: ["support"], requestId: "r-s" };
const TEXT = "Haircut, hair colour, keratin and bridal makeup by a trained team. Open six days a week with easy parking near the main road. Book by phone 98765 43210.";
let n = 0;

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
  await AdStory.init();
});

async function place(kind = "service", slug = "salons") {
  const category = await Category.create({ slug, name: "Salons", kind, fields: [{ key: "for", label: "Good for", type: "select", options: ["everyone", "bridal"], optionLabels: { everyone: "Everyone" }, required: false, order: 1, enabled: true }] });
  const city = await Location.create({ type: "city", slug: "surat", name: "Surat" });
  return { category, city };
}

async function ad(at: { category: { _id: unknown }; city: { _id: unknown } }, extra: Record<string, unknown> = {}) {
  n += 1;
  return Listing.create({ ownerId: new mongoose.Types.ObjectId(), status: "active", categoryId: at.category._id, cityId: at.city._id, title: `Unisex hair salon in Adajan ${n}`, slug: `salon-${n}`, code: `ab${String(100 + n)}`, description: TEXT, price: 499, attributes: { for: "everyone" }, contact: { phone: "9876543210" }, ...extra } as never);
}

const switchOn = (when = new Date(Date.now() - 60_000)) => saveAdStories(admin, { on: true }, when);

describe("the wording check", () => {
  const base = { title: "Unisex hair salon in Adajan", description: TEXT, categoryKind: "service", categorySlug: "salons" };
  it("lets ordinary ads through and leaves out people listings, unknown kinds and personals sections", () => {
    expect(whyNotStory(base)).toBeNull();
    // A road name is not a doubtful word.
    expect(whyNotStory({ ...base, title: "2 BHK flat near VIP Road" })).toBeNull();
    for (const kind of ["people", "", "other"]) expect(whyNotStory({ ...base, categoryKind: kind })).toBe("category");
    for (const slug of ["transgender", "male-calling"]) expect(whyNotStory({ ...base, categorySlug: slug })).toBe("category");
  });
  it("sees doubtful wording, also in fancy lettering", () => {
    const fancy = [..."high profile"].map((c) => (c === " " ? c : String.fromCodePoint(0x1d5ee + c.charCodeAt(0) - 97))).join("");
    for (const words of ["high profile", "cash on delivery", "incall and outcall", "Ria, 22 years", "no advance", fancy]) expect(whyNotStory({ ...base, description: `${TEXT} ${words}` }), words).toBe("wording");
  });
  it("fails closed on text it cannot read: short, spelled out letter by letter, or another script", () => {
    expect(whyNotStory({ ...base, description: "Call now" })).toBe("too short");
    expect(whyNotStory({ ...base, title: "Hair salon 98765-43210" })).toBe("phone in title");
    expect(whyNotStory({ ...base, description: `${TEXT} a b c d e` })).toBe("spelled out");
    expect(whyNotStory({ ...base, description: "\u0939\u092e\u093e\u0930\u0947 \u092f\u0939\u093e\u0901 ".repeat(20) })).toBe("cannot be read");
  });
});

describe("the switch", () => {
  it("is off until an admin turns it on, and only an admin can", async () => {
    expect(await readAdStories()).toEqual({ on: false, startedAt: null });
    await ad(await place());
    expect(await runAdStories("r")).toEqual({ drafted: 0, closed: 0 });
    await expect(saveAdStories(support, { on: true })).rejects.toThrow();
    await switchOn();
    expect((await readAdStories()).on).toBe(true);
  });
});

describe("the nightly run", () => {
  it("makes a draft, never a published post, with no phone number and none of the seller's own description", async () => {
    await switchOn();
    const made = await ad(await place(), { title: "Unisex hair salon in Adajan" });
    expect((await runAdStories("r")).drafted).toBe(1);
    const post = await BlogPost.findOne().lean();
    expect(post?.status).toBe("draft");
    expect(post?.title).toBe("Unisex hair salon in Adajan in Surat");
    expect(post?.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(post?.body).toContain("Good for: Everyone");
    expect(post?.body).toContain("Price: \u20b9499");
    expect(post?.body).toContain("(/salons/surat/)");
    expect(post?.body).toContain(`-${made.code}/)`);
    expect(`${post?.title} ${post?.body}`).not.toMatch(/98765|keratin/);
    // A second night does not make it again, also not after the team deleted the draft.
    await BlogPost.deleteMany({});
    expect((await runAdStories("r")).drafted).toBe(0);
  });

  it("never uses an ad posted before the switch was turned on, also not after off and on again", async () => {
    const at = await place();
    await ad(at);
    await switchOn(new Date(Date.now() + 1000));
    expect((await runAdStories("r")).drafted).toBe(0);
    await saveAdStories(admin, { on: false });
    await switchOn(new Date(Date.now() + 2000));
    expect((await runAdStories("r")).drafted).toBe(0);
  });

  it("leaves out people listings, ads that are not live and words on the admin's blocked list, and stops at the nightly limit", async () => {
    await switchOn();
    const at = await place();
    const people = await Category.create({ slug: "meetups", name: "Meetups", kind: "people" });
    await ad({ category: people, city: at.city });
    await ad(at, { status: "paused" });
    await BannedWord.create({ text: "zebraword" });
    await ad(at, { description: `${TEXT} ZebraWord` });
    expect((await runAdStories("r")).drafted).toBe(0);
    for (let i = 0; i < DRAFTS_PER_RUN + 2; i += 1) await ad(at);
    expect((await runAdStories("r")).drafted).toBe(DRAFTS_PER_RUN);
    expect((await runAdStories("r")).drafted).toBe(2);
  });

  it("takes a published post back to draft when its ad ends or its wording changes, even with the switch off", async () => {
    await switchOn();
    const at = await place();
    const ended = await ad(at);
    const edited = await ad(at);
    const fine = await ad(at);
    await runAdStories("r");
    await BlogPost.updateMany({}, { $set: { status: "published" } });
    await saveAdStories(admin, { on: false });
    await Listing.updateOne({ _id: ended._id }, { $set: { status: "expired" } });
    await Listing.updateOne({ _id: edited._id }, { $set: { description: `${TEXT} high profile` } });
    expect(await runAdStories("r")).toEqual({ drafted: 0, closed: 2 });
    const live = await BlogPost.find({ status: "published" }).lean();
    expect(live.map((post) => post.slug?.slice(-5))).toEqual([fine.code]);
  });
});

it("cleans a seller's title: numbers, dashes and link brackets go", () => {
  expect(cleanLine("Flat [x](/y/) \u2013 call +91 98765-43210")).toBe("Flat x (/y/), call");
});
