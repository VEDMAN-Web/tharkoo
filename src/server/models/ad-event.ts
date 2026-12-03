import { Schema, type Types } from "mongoose";
import { collectionName, modelName } from "@/server/models/names";
import { registerModel } from "@/server/models/register";

/**
 * H6.17: one row per (ad, visitor, type). The unique index is what makes "once per visitor, per ad, ever" hold
 * under concurrent requests: only the insert that wins increments the counter.
 * `visitorKey` is an HMAC of the signed-in user id or of the first-party visitor cookie. No IP, no raw cookie.
 */
export type AdEventType = "view" | "click";

export interface AdEventDoc {
  _id?: Types.ObjectId;
  listingId: Types.ObjectId;
  visitorKey: string;
  type: AdEventType;
  createdAt?: Date;
}

/**
 * Real counts for one ad, kept apart from the Listing document so the generic admin editor for Listing cannot write them.
 * `realViews` / `realClicks` only grow, from AdEvent inserts.
 * The shown number = set value + (real - real-at-set). Admins set `viewsSet` / `clicksSet`; the server records the real count at that moment.
 */
export interface AdCounterDoc {
  _id?: Types.ObjectId;
  listingId: Types.ObjectId;
  realViews: number;
  realClicks: number;
  viewsSet: number;
  viewsRealAtSet: number;
  clicksSet: number;
  clicksRealAtSet: number;
  countsSetAt?: Date | null;
  countsSetBy?: string | null;
  /** Real views and clicks that came in while counting was off (overall switch or this ad's switch). The shown number leaves them out. */
  offViews?: number;
  offClicks?: number;
  /** The auto part at the moment the admin set the number, so a set number is exact and auto goes on from there. */
  viewsAutoAtSet?: number;
  clicksAutoAtSet?: number;
  /** Auto increase (see analytics/auto-counts.ts). autoOff: this ad's own switch. autoBank: steps earned in earlier running periods. autoRunSince: start of the current one. */
  autoOff?: boolean;
  autoBank?: number;
  autoRunSince?: Date | null;
  /** A fixed amount per step for this ad (null or missing = random 1 to 10), and the auto views and clicks banked before the current setting. */
  autoViewsPerStep?: number | null;
  autoClicksPerStep?: number | null;
  autoViewsBase?: number;
  autoClicksBase?: number;
  updatedAt?: Date;
}

const adEventSchema = new Schema<AdEventDoc>(
  {
    listingId: { type: Schema.Types.ObjectId, required: true },
    visitorKey: { type: String, required: true, maxlength: 128 },
    type: { type: String, enum: ["view", "click"], required: true },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: collectionName("ad_events", "AdEvent"),
  },
);
adEventSchema.index({ listingId: 1, visitorKey: 1, type: 1 }, { unique: true });
/** H14.3: the seller dashboard counts events by ad, type and day. This keeps that range query off the unique index's visitor part. */
adEventSchema.index({ listingId: 1, type: 1, createdAt: 1 });

const adCounterSchema = new Schema<AdCounterDoc>(
  {
    listingId: { type: Schema.Types.ObjectId, required: true },
    realViews: { type: Number, default: 0, min: 0 },
    realClicks: { type: Number, default: 0, min: 0 },
    viewsSet: { type: Number, default: 0, min: 0 },
    viewsRealAtSet: { type: Number, default: 0, min: 0 },
    clicksSet: { type: Number, default: 0, min: 0 },
    clicksRealAtSet: { type: Number, default: 0, min: 0 },
    countsSetAt: { type: Date, default: null },
    countsSetBy: { type: String, default: null },
    offViews: { type: Number, default: 0, min: 0 },
    offClicks: { type: Number, default: 0, min: 0 },
    viewsAutoAtSet: { type: Number, default: 0, min: 0 },
    clicksAutoAtSet: { type: Number, default: 0, min: 0 },
    // No defaults on these three: "never recorded" must stay different from "false / 0 / null".
    autoOff: { type: Boolean },
    autoBank: { type: Number, min: 0 },
    autoRunSince: { type: Date },
    autoViewsPerStep: { type: Number, min: 0 },
    autoClicksPerStep: { type: Number, min: 0 },
    autoViewsBase: { type: Number, min: 0 },
    autoClicksBase: { type: Number, min: 0 },
  },
  {
    timestamps: { createdAt: false, updatedAt: true },
    collection: collectionName("ad_counters", "AdCounter"),
  },
);
adCounterSchema.index({ listingId: 1 }, { unique: true });

export const AdEvent = registerModel<AdEventDoc>(modelName("AdEvent"), adEventSchema);
export const AdCounter = registerModel<AdCounterDoc>(modelName("AdCounter"), adCounterSchema);
