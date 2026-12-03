import type { Types } from "mongoose";
import { connectDb } from "@/lib/db";
import { isDuplicateKey } from "@/server/http";
import { readViewsSettings } from "@/server/analytics/views-settings";
import { AdCounter, AdEvent, type AdEventType } from "@/server/models/ad-event";
import { Listing } from "@/server/models/listing";

export interface AdEventInput {
  slug: string;
  type: AdEventType;
}

export interface RecordActor {
  /** HMAC from visitorKeyFor(). Null only when the caller has neither a user nor a cookie. */
  visitorKey: string | null;
  userId?: string;
  isStaff: boolean;
  isBot: boolean;
}

type ListingRow = { _id: Types.ObjectId; slug?: string; ownerId: Types.ObjectId };

/**
 * Inserts one AdEvent row. Returns false when the visitor already counted this ad for this type.
 * The unique index decides the race: only the insert that wins returns true.
 */
async function insertOnce(listingId: Types.ObjectId, visitorKey: string, type: AdEventType): Promise<boolean> {
  try {
    await AdEvent.create({ listingId, visitorKey, type });
    return true;
  } catch (error) {
    if (isDuplicateKey(error)) return false;
    throw error;
  }
}

/**
 * Adds one to the real counter. Upserts the counter row once; a concurrent first insert is retried as a plain update.
 * While counting is off (the overall switch, or this ad's own switch) the real count still goes up, and the same event is also
 * added to the "off" count, which the shown number leaves out: the shown number stands still, the real statistics stay true.
 */
async function bumpReal(listingId: Types.ObjectId, type: AdEventType, overallOff: boolean): Promise<void> {
  const field = type === "view" ? "realViews" : "realClicks";
  const offField = type === "view" ? "offViews" : "offClicks";
  const update = [
    {
      $set: {
        listingId,
        [field]: { $add: [{ $ifNull: ["$" + field, 0] }, 1] },
        [offField]: { $add: [{ $ifNull: ["$" + offField, 0] }, { $cond: [{ $or: [overallOff, { $eq: [{ $ifNull: ["$autoOff", false] }, true] }] }, 1, 0] }] },
        updatedAt: "$NOW",
      },
    },
  ];
  try {
    await AdCounter.updateOne({ listingId }, update, { upsert: true, updatePipeline: true });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    await AdCounter.updateOne({ listingId }, update, { updatePipeline: true });
  }
}

/**
 * H6.17: counts views and clicks once per visitor, per ad, ever.
 * Not counted: bots and ads that are not active (drafts, previews, removed). H22.12 (Vedant, 29 Nov): staff and the ad's owner
 * are counted like any visitor.
 * Returns how many new rows were counted.
 */
export async function recordAdEvents(events: AdEventInput[], actor: RecordActor): Promise<{ counted: number }> {
  if (actor.isBot || !actor.visitorKey || events.length === 0) return { counted: 0 };
  await connectDb();
  await Promise.all([AdEvent.init(), AdCounter.init()]);
  const overallOff = !(await readViewsSettings()).on;
  const slugs = [...new Set(events.map((event) => event.slug))];
  const rows = await Listing.find({ slug: { $in: slugs }, status: "active" })
    .select("_id slug ownerId")
    .lean<ListingRow[]>();
  const bySlug = new Map(rows.map((row) => [row.slug ?? "", row]));
  const handled = new Set<string>();
  let counted = 0;
  for (const event of events) {
    const listing = bySlug.get(event.slug);
    if (!listing) continue;
    const once = `${String(listing._id)}:${event.type}`;
    if (handled.has(once)) continue;
    handled.add(once);
    if (await insertOnce(listing._id, actor.visitorKey, event.type)) {
      await bumpReal(listing._id, event.type, overallOff);
      counted += 1;
    }
  }
  return { counted };
}
