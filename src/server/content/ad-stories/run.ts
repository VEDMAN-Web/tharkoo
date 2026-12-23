import mongoose, { type Model, type Types } from "mongoose";
import { connectDb } from "@/lib/db";
import { refreshPublicCache } from "@/lib/cache";
import { adAddress } from "@/lib/ad-address";
import { AuditRepository } from "@/server/audit";
import { effectiveKind } from "@/server/categories/kinds";
import { assertCleanText } from "@/server/listings/service";
import { demoFilter } from "@/server/listings/demo-ads";
import { BlogPost, Category, Listing, Location } from "@/server/models";
import type { FieldDefinition } from "@/server/shared/fields";
import { plainWords, whyNotStory } from "./check";
import { buildStory } from "./build";
import { readAdStories } from "./setting";

/**
 * H26.1: the nightly step of "blog drafts from ads". A new ad that passes the check becomes a DRAFT blog post, never a published one:
 * the team reads it in Admin -> Blog posts and publishes it. A post is taken back to draft when its ad ends or no longer passes.
 */

/** A few good posts a day, so that the team can read them all. */
export const DRAFTS_PER_RUN = 5;
const SCAN_MAX = 300;

interface StoryRow {
  listingId: Types.ObjectId;
  postId: Types.ObjectId | null;
  /** "skipped": looked at once and left out. "open": has a post to watch. "closed": the ad ended and its post was taken down. */
  state: "open" | "skipped" | "closed";
}

export const AdStory: Model<StoryRow> =
  (mongoose.models.AdStory as Model<StoryRow> | undefined) ??
  mongoose.model<StoryRow>(
    "AdStory",
    new mongoose.Schema<StoryRow>(
      { listingId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true }, postId: { type: mongoose.Schema.Types.ObjectId, default: null }, state: { type: String, required: true, index: true } },
      { collection: "ad_stories", versionKey: false, timestamps: true },
    ),
  );

type AdRow = {
  _id: Types.ObjectId;
  title: string;
  description: string;
  code?: string;
  price?: number;
  status: string;
  categoryId: Types.ObjectId;
  cityId?: Types.ObjectId;
  districtId?: Types.ObjectId;
  attributes?: Record<string, unknown>;
};
type CategoryRow = { slug: string; name: string; kind?: string; fields?: FieldDefinition[]; enabled?: boolean; deletedAt?: Date | null };
const AD_FIELDS = "title description code price status categoryId cityId districtId attributes";

const audit = new AuditRepository();

async function passes(ad: AdRow, category: CategoryRow | null): Promise<boolean> {
  if (!category || category.deletedAt || category.enabled === false) return false;
  if (whyNotStory({ title: ad.title, description: ad.description, categoryKind: effectiveKind(category), categorySlug: category.slug })) return false;
  try {
    // The admin's own list of blocked words, on the words as written and after fancy lettering is undone.
    await assertCleanText([ad.title, ad.description, plainWords(`${ad.title} ${ad.description}`)]);
    return true;
  } catch {
    return false;
  }
}

const categoryOf = (id: Types.ObjectId) => Category.findById(id).select("slug name kind fields enabled deletedAt").lean<CategoryRow | null>();
const placeOf = (id: Types.ObjectId | undefined) => (id ? Location.findById(id).select("name slug").lean<{ name: string; slug: string } | null>() : Promise.resolve(null));

async function makeDrafts(startedAt: Date, requestId: string, now: Date): Promise<number> {
  const seen = await AdStory.find().select("listingId").lean<{ listingId: Types.ObjectId }[]>();
  const demo = await demoFilter();
  const ads = await Listing.find({ status: "active", createdAt: { $gte: startedAt }, _id: { $nin: seen.map((row) => row.listingId) }, ...(demo ? { $nor: [demo] } : {}) })
    .sort({ createdAt: 1 })
    .limit(SCAN_MAX)
    .select(AD_FIELDS)
    .lean<AdRow[]>();
  let made = 0;
  for (const ad of ads) {
    if (made >= DRAFTS_PER_RUN) break;
    const [category, city, area] = await Promise.all([categoryOf(ad.categoryId), placeOf(ad.cityId), placeOf(ad.districtId)]);
    if (!category || !city || !ad.code || !(await passes(ad, category))) {
      await AdStory.updateOne({ listingId: ad._id }, { $setOnInsert: { postId: null, state: "skipped" } }, { upsert: true });
      continue;
    }
    const story = buildStory({
      title: ad.title,
      code: ad.code,
      address: adAddress({ categorySlug: category.slug, citySlug: city.slug, title: ad.title, code: ad.code }),
      price: ad.price ?? null,
      category: { name: category.name, slug: category.slug, kind: effectiveKind(category), fields: category.fields ?? [] },
      city,
      area: area?.name ?? "",
      attributes: ad.attributes ?? {},
    });
    const post = await BlogPost.findOneAndUpdate(
      { slug: story.slug },
      { $setOnInsert: { ...story, status: "draft", author: "Tharkoo team", category: category.name, date: now.toISOString().slice(0, 10) } },
      { upsert: true, returnDocument: "after" },
    ).lean<{ _id: Types.ObjectId } | null>();
    if (!post) continue;
    await AdStory.updateOne({ listingId: ad._id }, { $set: { postId: post._id, state: "open" } }, { upsert: true });
    await audit.append({
      actorId: null,
      actorType: "worker",
      action: "blogpost.from_ad",
      targetType: "BlogPost",
      targetId: String(post._id),
      targetLabel: story.title,
      requestId,
      after: { status: "draft", listingId: String(ad._id) },
      summary: `Made a blog draft from the ad "${story.title}"`.slice(0, 300),
    });
    made += 1;
  }
  return made;
}

/** Runs even when the switch is off, so a post never outlives its ad. */
async function closeEnded(requestId: string): Promise<number> {
  const open = await AdStory.find({ state: "open" }).lean<(StoryRow & { _id: Types.ObjectId })[]>();
  let closed = 0;
  for (const row of open) {
    const ad = await Listing.findById(row.listingId).select(AD_FIELDS).lean<AdRow | null>();
    if (ad && ad.status === "active" && (await passes(ad, await categoryOf(ad.categoryId)))) continue;
    const post = await BlogPost.findOneAndUpdate({ _id: row.postId, status: { $ne: "draft" } }, { $set: { status: "draft" } }).lean<{ _id: Types.ObjectId; title?: string } | null>();
    await AdStory.updateOne({ _id: row._id }, { $set: { state: "closed" } });
    if (!post) continue;
    await audit.append({
      actorId: null,
      actorType: "worker",
      action: "blogpost.ad_ended",
      targetType: "BlogPost",
      targetId: String(post._id),
      targetLabel: post.title ?? "",
      requestId,
      after: { status: "draft" },
      summary: "Took a blog post off the site because its ad ended or changed",
    });
    closed += 1;
  }
  return closed;
}

export async function runAdStories(requestId: string, now: Date = new Date()): Promise<{ drafted: number; closed: number }> {
  await connectDb();
  const closed = await closeEnded(requestId);
  const setting = await readAdStories();
  const drafted = setting.on && setting.startedAt ? await makeDrafts(setting.startedAt, requestId, now) : 0;
  if (closed > 0) await refreshPublicCache("ad stories");
  return { drafted, closed };
}
