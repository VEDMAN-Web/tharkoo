import { z } from "zod";
import { Types } from "mongoose";
import { connectDb } from "@/lib/db";
import { isAdminRole } from "@/lib/ui/site-content";
import { AuditRepository } from "@/server/audit";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/http";
import { afterAmountChange, afterChange, isRunning, validCountPair } from "@/server/analytics/auto-counts";
import { autoNow, shownWithAuto, type ShownCounts } from "@/server/analytics/shown";
import { readViewsSettings } from "@/server/analytics/views-settings";
import { AdCounter } from "@/server/models/ad-event";
import { Listing } from "@/server/models/listing";

const audit = new AuditRepository();
const MAX_COUNT = 1_000_000_000;

export const adCountsBodySchema = z
  .object({
    views: z.number().int().min(0).max(MAX_COUNT),
    clicks: z.number().int().min(0).max(MAX_COUNT),
  })
  .strict();

export interface AdCountsView {
  shown: ShownCounts;
  real: ShownCounts;
  set: { views: number; clicks: number };
  setAt: string | null;
  setBy: string | null;
  /** The auto increase added since the numbers were last set. */
  auto: ShownCounts;
  /** This ad's own switch: true = the numbers of this ad do not move. */
  autoOff: boolean;
  /** A fixed amount per step for this ad, or null for a random 1 to 10. */
  viewsPerStep: number | null;
  clicksPerStep: number | null;
  /** The overall switch (Settings, Views and clicks). */
  overallOn: boolean;
  /** Has the auto clock been started by an admin yet. */
  autoStarted: boolean;
}

type ListingState = { _id: Types.ObjectId; status?: string; publishedAt?: Date; createdAt?: Date };

async function listingState(listingId: Types.ObjectId): Promise<ListingState | null> {
  return Listing.findById(listingId).select("_id status publishedAt createdAt").lean<ListingState | null>();
}

/** Shown and real counts for one ad, for the admin screen and the audit row. */
export async function adCountsFor(listingId: string): Promise<AdCountsView> {
  await connectDb();
  const id = new Types.ObjectId(listingId);
  const [counter, listing, settings] = await Promise.all([AdCounter.findOne({ listingId: id }).lean(), listingState(id), readViewsSettings()]);
  const context = { listingId, listing: listing ?? {}, segments: settings.segments, now: Date.now() };
  const auto = autoNow(counter, context);
  return {
    shown: shownWithAuto(counter, context),
    real: { views: counter?.realViews ?? 0, clicks: counter?.realClicks ?? 0 },
    set: { views: counter?.viewsSet ?? 0, clicks: counter?.clicksSet ?? 0 },
    setAt: counter?.countsSetAt ? new Date(counter.countsSetAt).toISOString() : null,
    setBy: counter?.countsSetBy ?? null,
    auto: { views: Math.max(0, auto.views - (counter?.viewsAutoAtSet ?? 0)), clicks: Math.max(0, auto.clicks - (counter?.clicksAutoAtSet ?? 0)) },
    autoOff: counter?.autoOff === true,
    viewsPerStep: typeof counter?.autoViewsPerStep === "number" ? counter.autoViewsPerStep : null,
    clicksPerStep: typeof counter?.autoClicksPerStep === "number" ? counter.autoClicksPerStep : null,
    overallOn: settings.on,
    autoStarted: settings.startedAt !== null,
  };
}

/**
 * H6.17: admin and superadmin only. Sets the shown views and clicks. The real counts are not touched:
 * the server records the real count at this moment, so later visitors add on top of the number set here.
 * The write is one pipeline update, so a view that lands during the save is never lost or counted twice.
 */
export async function setAdCounts(input: {
  listingId: string;
  views: number;
  clicks: number;
  actor: { id: string; roles: string[] };
  requestId: string;
}) {
  if (!isAdminRole(input.actor.roles)) throw new ForbiddenError("Only an admin can change views and clicks");
  const parsed = adCountsBodySchema.safeParse({ views: input.views, clicks: input.clicks });
  if (!parsed.success) throw new ValidationError("Enter whole numbers, 0 or more");
  if (!validCountPair(parsed.data.views, parsed.data.clicks)) throw new ValidationError("Views must be more than clicks. Write fewer clicks than views.");
  if (!Types.ObjectId.isValid(input.listingId)) throw new NotFoundError("Ad not found");
  await connectDb();
  const listingId = new Types.ObjectId(input.listingId);
  const exists = await Listing.exists({ _id: listingId });
  if (!exists) throw new NotFoundError("Ad not found");
  const before = await adCountsFor(input.listingId);
  const now = "$NOW";
  // The auto part at this moment: the number set here is exact, and auto goes on from it.
  const [current, listing, settings] = await Promise.all([AdCounter.findOne({ listingId }).lean(), listingState(listingId), readViewsSettings()]);
  const autoAtSet = autoNow(current, { listingId: input.listingId, listing: listing ?? {}, segments: settings.segments, now: Date.now() });
  await AdCounter.updateOne(
    { listingId },
    [
      {
        $set: {
          listingId,
          viewsSet: parsed.data.views,
          viewsRealAtSet: { $subtract: [{ $ifNull: ["$realViews", 0] }, { $ifNull: ["$offViews", 0] }] },
          viewsAutoAtSet: autoAtSet.views,
          clicksSet: parsed.data.clicks,
          clicksRealAtSet: { $subtract: [{ $ifNull: ["$realClicks", 0] }, { $ifNull: ["$offClicks", 0] }] },
          clicksAutoAtSet: autoAtSet.clicks,
          realViews: { $ifNull: ["$realViews", 0] },
          realClicks: { $ifNull: ["$realClicks", 0] },
          countsSetAt: now,
          countsSetBy: input.actor.id,
          updatedAt: now,
        },
      },
    ],
    { upsert: true, updatePipeline: true },
  );
  const after = await adCountsFor(input.listingId);
  await audit.append({
    actorId: input.actor.id,
    actorType: "admin",
    action: "ad.counts.update",
    targetType: "listing",
    targetId: input.listingId,
    requestId: input.requestId,
    before: { shown: before.shown, set: before.set, real: before.real },
    after: { shown: after.shown, set: after.set, real: after.real },
  });
  return after;
}

/**
 * Admin and superadmin only. Turns the auto increase and the counting of ONE ad off or on. Off: the numbers of this ad stop moving
 * (no auto steps, and new real views and clicks are not added to what is shown). On: they carry on from where they stopped.
 * The steps earned so far are kept (see analytics/auto-counts.ts). Real counts are never changed.
 */
export async function setAdAutoOff(input: { listingId: string; off: boolean; actor: { id: string; roles: string[] }; requestId: string }) {
  if (!isAdminRole(input.actor.roles)) throw new ForbiddenError("Only an admin can change views and clicks");
  if (typeof input.off !== "boolean") throw new ValidationError("Choose ON or OFF");
  if (!Types.ObjectId.isValid(input.listingId)) throw new NotFoundError("Ad not found");
  await connectDb();
  const listingId = new Types.ObjectId(input.listingId);
  const listing = await listingState(listingId);
  if (!listing) throw new NotFoundError("Ad not found");
  const before = await adCountsFor(input.listingId);
  const [counter, settings] = await Promise.all([AdCounter.findOne({ listingId }).lean(), readViewsSettings()]);
  const now = Date.now();
  const state = { autoOff: counter?.autoOff, autoBank: counter?.autoBank, autoRunSince: counter?.autoRunSince };
  const change = isRunning(state, listing) === isRunning({ ...state, autoOff: input.off }, listing) ? null : afterChange(state, listing, listing, settings.segments, now, { ...state, autoOff: input.off });
  await AdCounter.collection.updateOne(
    { listingId },
    {
      $set: {
        autoOff: input.off,
        updatedAt: new Date(now),
        ...(change ? { autoBank: change.autoBank, autoRunSince: change.autoRunSince === null ? null : new Date(change.autoRunSince) } : {}),
      },
    },
    { upsert: true },
  );
  const after = await adCountsFor(input.listingId);
  await audit.append({
    actorId: input.actor.id,
    actorType: "admin",
    action: "ad.counts.auto",
    targetType: "listing",
    targetId: input.listingId,
    requestId: input.requestId,
    before: { autoOff: before.autoOff, shown: before.shown },
    after: { autoOff: after.autoOff, shown: after.shown },
  });
  return after;
}

const MAX_PER_STEP = 10_000;
const perStepSchema = z.number().int().min(0).max(MAX_PER_STEP).nullable();

/**
 * Admin and superadmin only. Sets how much ONE ad adds each automatic step: a fixed number of views and a fixed number of clicks, or
 * null for a random 1 to 10 (the default). The auto views and clicks earned so far are kept, so the shown numbers never jump; the
 * new amount applies from the next step. Pausing, the ad's own switch and the overall switch work as before.
 */
export async function setAdAmount(input: {
  listingId: string;
  viewsPerStep: number | null;
  clicksPerStep: number | null;
  actor: { id: string; roles: string[] };
  requestId: string;
}) {
  if (!isAdminRole(input.actor.roles)) throw new ForbiddenError("Only an admin can change views and clicks");
  const views = perStepSchema.safeParse(input.viewsPerStep);
  const clicks = perStepSchema.safeParse(input.clicksPerStep);
  if (!views.success || !clicks.success) throw new ValidationError(`Write whole numbers from 0 to ${MAX_PER_STEP}, or leave the box empty for a random 1 to 10`);
  // Views stay above clicks: a fixed number of clicks needs a fixed number of views that is more than it.
  if (clicks.data !== null && (views.data === null || !validCountPair(views.data, clicks.data))) {
    throw new ValidationError("Clicks per step must be fewer than views per step, and views per step must be written too.");
  }
  if (!Types.ObjectId.isValid(input.listingId)) throw new NotFoundError("Ad not found");
  await connectDb();
  const listingId = new Types.ObjectId(input.listingId);
  const listing = await listingState(listingId);
  if (!listing) throw new NotFoundError("Ad not found");
  const before = await adCountsFor(input.listingId);
  const [counter, settings] = await Promise.all([AdCounter.findOne({ listingId }).lean(), readViewsSettings()]);
  const now = Date.now();
  const next = afterAmountChange(input.listingId, counter ?? {}, listing, settings.segments, now, { viewsPerStep: views.data, clicksPerStep: clicks.data });
  await AdCounter.collection.updateOne(
    { listingId },
    {
      $set: {
        autoViewsPerStep: next.autoViewsPerStep,
        autoClicksPerStep: next.autoClicksPerStep,
        autoViewsBase: next.autoViewsBase,
        autoClicksBase: next.autoClicksBase,
        autoBank: next.autoBank,
        autoRunSince: next.autoRunSince === null ? null : new Date(next.autoRunSince),
        updatedAt: new Date(now),
      },
    },
    { upsert: true },
  );
  const after = await adCountsFor(input.listingId);
  await audit.append({
    actorId: input.actor.id,
    actorType: "admin",
    action: "ad.counts.amount",
    targetType: "listing",
    targetId: input.listingId,
    requestId: input.requestId,
    before: { viewsPerStep: before.viewsPerStep, clicksPerStep: before.clicksPerStep, shown: before.shown },
    after: { viewsPerStep: after.viewsPerStep, clicksPerStep: after.clicksPerStep, shown: after.shown },
  });
  return after;
}
