import type { Types } from "mongoose";
import { connectDb } from "@/lib/db";
import { afterChange, type AutoListing, type AutoState } from "@/server/analytics/auto-counts";
import { readViewsSettings } from "@/server/analytics/views-settings";
import { AdCounter } from "@/server/models/ad-event";

/**
 * Keeps the auto increase honest when an ad goes live, is paused, expires, is removed or comes back. The Listing model calls this
 * from one place (its save and update hooks), so every path that changes the status is covered, including bulk updates.
 *
 * When an ad stops running, the steps it earned so far are put in its bank; when it runs again a new running period starts. So the
 * numbers carry on from where they stopped (see auto-counts.ts). Real counts are not touched here.
 */

/** The clock of this module. A test replaces `now` to move time. */
export const autoClock = { now: (): number => Date.now() };

export interface RunChange {
  id: Types.ObjectId;
  before: AutoListing;
  after: AutoListing;
}

type CounterState = AutoState & { listingId: Types.ObjectId };

/** Records the ads that started or stopped running. Never throws: a counter that could not be saved must not stop a status change. */
export async function recordRunChanges(changes: RunChange[]): Promise<void> {
  if (changes.length === 0) return;
  try {
    await connectDb();
    const settings = await readViewsSettings();
    // Nothing to keep until the auto clock has started: an ad never recorded runs "since it went live", and the clock is 0 before it began.
    if (settings.segments.length === 0) return;
    const now = autoClock.now();
    const rows = await AdCounter.find({ listingId: { $in: changes.map((change) => change.id) } })
      .select("listingId autoOff autoBank autoRunSince")
      .lean<CounterState[]>();
    const byId = new Map(rows.map((row) => [String(row.listingId), row]));
    const operations = [];
    for (const change of changes) {
      const state = byId.get(String(change.id)) ?? {};
      const next = afterChange(state, change.before, change.after, settings.segments, now);
      if (!next) continue;
      operations.push({
        updateOne: {
          filter: { listingId: change.id },
          update: { $set: { autoBank: next.autoBank, autoRunSince: next.autoRunSince === null ? null : new Date(next.autoRunSince), updatedAt: new Date(now) } },
          upsert: true,
        },
      });
    }
    if (operations.length > 0) await AdCounter.collection.bulkWrite(operations as never);
  } catch (error) {
    console.error("views.auto_state_failed", error instanceof Error ? error.message : error);
  }
}
