import { autoCountsFor, clicksBelowViews, type AutoListing, type AutoSegment } from "@/server/analytics/auto-counts";
import type { AdCounterDoc } from "@/server/models/ad-event";

export interface ShownCounts {
  views: number;
  clicks: number;
}

/** Pure: the admin's set number plus every real count after the moment it was set. Never below 0. */
export function shownValue(set: number, real: number, realAtSet: number): number {
  return Math.max(0, set + (real - realAtSet));
}

/**
 * The admin's set number plus the real counts after it, leaving out the real counts that came in while counting was off
 * (offViews, offClicks). `viewsRealAtSet` holds real minus off at the moment of the set, so an old row (off is 0) reads as before.
 */
export function shownFrom(counter: Partial<AdCounterDoc> | null | undefined): ShownCounts {
  return {
    views: shownValue(counter?.viewsSet ?? 0, (counter?.realViews ?? 0) - (counter?.offViews ?? 0), counter?.viewsRealAtSet ?? 0),
    clicks: shownValue(counter?.clicksSet ?? 0, (counter?.realClicks ?? 0) - (counter?.offClicks ?? 0), counter?.clicksRealAtSet ?? 0),
  };
}

/** What the auto increase of an ad adds on top of the shown numbers: the auto part now, less the auto part when the admin last set the numbers. */
export interface AutoContext {
  listingId: string;
  listing: AutoListing;
  segments: readonly AutoSegment[];
  now: number;
}

export function autoNow(counter: Partial<AdCounterDoc> | null | undefined, context: AutoContext): ShownCounts {
  return autoCountsFor(context.listingId, counter ?? {}, context.listing, context.segments, context.now);
}

/** The numbers visitors see: set number + real since + auto since. Never below 0, and clicks always fewer than views. */
export function shownWithAuto(counter: Partial<AdCounterDoc> | null | undefined, context: AutoContext): ShownCounts {
  const base = shownFrom(counter);
  if (context.segments.length === 0) return clicksBelowViews(base);
  const auto = autoNow(counter, context);
  return clicksBelowViews({
    views: Math.max(0, base.views + auto.views - (counter?.viewsAutoAtSet ?? 0)),
    clicks: Math.max(0, base.clicks + auto.clicks - (counter?.clicksAutoAtSet ?? 0)),
  });
}
