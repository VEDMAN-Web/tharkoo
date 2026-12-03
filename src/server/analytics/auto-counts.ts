/**
 * Auto increase of the shown views and clicks. Pure: no database, no clock of its own (the caller passes the time), so the rules are
 * unit tested.
 *
 * How it works, in short:
 * - One shared clock counts "steps". It is a list of segments: from `at`, `cum` steps were already counted, and while `on` one more
 *   step is added every `intervalMin` minutes. Turning the overall switch off, on, or changing the interval just adds a segment, so
 *   nothing per ad has to be rewritten.
 * - An ad earns the steps of the clock only while it is RUNNING: live (active) and with its own switch on. Steps earned in earlier
 *   running periods are kept in `autoBank`. So an ad that is paused and turned on again carries on from where it stopped.
 * - A step adds a number from 1 to 10 for views and another for clicks. The numbers come from a seeded generator (ad id, type, step
 *   number), so the same ad always gets the same numbers and a page refresh never changes what is shown.
 */

export const DEFAULT_INTERVAL_MIN = 60;
export const MIN_INTERVAL_MIN = 1;
export const MAX_INTERVAL_MIN = 60 * 24 * 7;
const MINUTE_MS = 60_000;
/** A guard so a wrong clock or a huge span can never make the loop run for long. */
const MAX_STEPS = 200_000;

export interface AutoSegment {
  /** When this segment starts (ms since 1970). */
  at: number;
  /** Steps counted by the clock before `at`. */
  cum: number;
  intervalMin: number;
  /** False while the overall switch is off: the clock stands still. */
  on: boolean;
}

/** The auto part of an ad's counter row. All optional: an ad nobody has touched has none of them. */
export interface AutoState {
  /** The ad's own switch: true = no auto increase for this ad. */
  autoOff?: boolean | null;
  /** Steps earned in earlier running periods. */
  autoBank?: number | null;
  /** When the current running period began. null = not running. undefined = never recorded: worked out from the ad itself. */
  autoRunSince?: Date | number | null;
  /**
   * A fixed amount per step for this ad (views and clicks apart). null or missing = a random 1 to 10 each step. Changing it banks the
   * auto views and clicks so far in autoViewsBase / autoClicksBase and starts counting steps again, so the numbers never jump.
   */
  autoViewsPerStep?: number | null;
  autoClicksPerStep?: number | null;
  autoViewsBase?: number | null;
  autoClicksBase?: number | null;
}

export interface AutoListing {
  status?: string | null;
  publishedAt?: Date | number | null;
  createdAt?: Date | number | null;
}

const ms = (value: Date | number | null | undefined): number | null => {
  if (value === null || value === undefined) return null;
  const n = value instanceof Date ? value.getTime() : value;
  return Number.isFinite(n) ? n : null;
};

/** Steps the shared clock has counted by time `t`. 0 before the first segment (nothing is configured yet). */
export function clockAt(segments: readonly AutoSegment[], t: number): number {
  let last: AutoSegment | undefined;
  for (const segment of segments) {
    if (segment.at <= t) last = segment;
    else break;
  }
  if (!last) return 0;
  if (!last.on) return last.cum;
  const interval = Math.max(MIN_INTERVAL_MIN, last.intervalMin) * MINUTE_MS;
  return last.cum + (t - last.at) / interval;
}

/** The segment list after the admin saves the overall switch and interval at `now`. A save that changes nothing adds nothing. */
export function nextSegments(segments: readonly AutoSegment[], now: number, input: { on: boolean; intervalMin: number }): AutoSegment[] {
  const intervalMin = clampInterval(input.intervalMin);
  const last = segments[segments.length - 1];
  if (last && last.on === input.on && last.intervalMin === intervalMin) return [...segments];
  return [...segments, { at: now, cum: clockAt(segments, now), intervalMin, on: input.on }];
}

export function clampInterval(value: number | null | undefined): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < MIN_INTERVAL_MIN) return DEFAULT_INTERVAL_MIN;
  return Math.min(MAX_INTERVAL_MIN, n);
}

/** Is the ad earning steps right now: live, and its own switch on. */
export function isRunning(state: AutoState, listing: AutoListing): boolean {
  return listing.status === "active" && !state.autoOff;
}

/** When the ad's current running period began, or null when it is not running. An ad never recorded runs since it went live. */
export function runningSince(state: AutoState, listing: AutoListing): number | null {
  if (state.autoRunSince !== undefined) return ms(state.autoRunSince);
  if (!isRunning(state, listing)) return null;
  return ms(listing.publishedAt) ?? ms(listing.createdAt) ?? 0;
}

/** Steps the ad has earned by `now`, counting fractions (the bank plus the running period). */
export function earnedSteps(state: AutoState, listing: AutoListing, segments: readonly AutoSegment[], now: number): number {
  const since = runningSince(state, listing);
  const running = since === null ? 0 : Math.max(0, clockAt(segments, now) - clockAt(segments, since));
  return Math.max(0, (state.autoBank ?? 0) + running);
}

/** Whole steps the ad has earned by `now`. */
export function autoStepsFor(state: AutoState, listing: AutoListing, segments: readonly AutoSegment[], now: number): number {
  return Math.min(MAX_STEPS, Math.floor(earnedSteps(state, listing, segments, now) + 1e-9));
}

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0 || 0x9e3779b9;
}

/** The sum of the first `steps` numbers (each 1 to 10) of the ad's own sequence for views or clicks. */
export function autoAmount(listingId: string, type: "view" | "click", steps: number): number {
  const count = Math.min(MAX_STEPS, Math.max(0, Math.floor(steps)));
  let x = fnv1a(`${listingId}:${type}`);
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    sum += 1 + (x % 10);
  }
  return sum;
}

const isFixed = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** What `steps` steps add to the views: a fixed amount per step when the admin set one, else the ad's own random 1 to 10 numbers. */
function viewsOf(listingId: string, steps: number, perStep: number | null | undefined): number {
  if (isFixed(perStep)) return Math.min(MAX_STEPS, Math.floor(steps)) * Math.floor(perStep);
  return autoAmount(listingId, "view", steps);
}

/**
 * What `steps` steps add to the clicks. A fixed amount when the admin set one. Otherwise each step adds a part of that step's views
 * (between 15 and 75 percent, from the ad's own seeded numbers, rounded down), so the clicks added are always fewer than the views
 * added: views stay above clicks, however many steps pass.
 */
function clicksOf(listingId: string, steps: number, perStep: number | null | undefined, viewsPerStep: number | null | undefined): number {
  if (isFixed(perStep)) return Math.min(MAX_STEPS, Math.floor(steps)) * Math.floor(perStep);
  const count = Math.min(MAX_STEPS, Math.max(0, Math.floor(steps)));
  let v = fnv1a(`${listingId}:view`);
  let r = fnv1a(`${listingId}:share`);
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    v ^= v << 13;
    v >>>= 0;
    v ^= v >>> 17;
    v ^= v << 5;
    v >>>= 0;
    r ^= r << 13;
    r >>>= 0;
    r ^= r >>> 17;
    r ^= r << 5;
    r >>>= 0;
    const gain = isFixed(viewsPerStep) ? Math.floor(viewsPerStep) : 1 + (v % 10);
    sum += Math.floor(gain * (0.15 + ((r % 1000) / 1000) * 0.6));
  }
  return sum;
}

/**
 * The rule for what visitors see: views are always more than clicks. Clicks are kept below the views (and are 0 when there are no
 * views). A last safety for numbers that were set by hand, or real clicks that came in without a counted view.
 */
export function clicksBelowViews(shown: { views: number; clicks: number }): { views: number; clicks: number } {
  const views = Math.max(0, shown.views);
  return { views, clicks: Math.max(0, Math.min(shown.clicks, views - 1)) };
}

/** Is a views and clicks pair allowed: clicks fewer than views, or both 0. */
export function validCountPair(views: number, clicks: number): boolean {
  return (views === 0 && clicks === 0) || clicks < views;
}

/** The auto views and clicks of an ad at `now`: what was banked before the current amount setting, plus the steps since. */
export function autoCountsFor(listingId: string, state: AutoState, listing: AutoListing, segments: readonly AutoSegment[], now: number): { views: number; clicks: number } {
  const steps = autoStepsFor(state, listing, segments, now);
  return {
    views: Math.max(0, state.autoViewsBase ?? 0) + (steps === 0 ? 0 : viewsOf(listingId, steps, state.autoViewsPerStep)),
    clicks: Math.max(0, state.autoClicksBase ?? 0) + (steps === 0 ? 0 : clicksOf(listingId, steps, state.autoClicksPerStep, state.autoViewsPerStep)),
  };
}

/**
 * The new auto state when the admin changes the amount per step of one ad at `now` (null = random 1 to 10). The auto views and
 * clicks so far move to the base and the steps start from 0 again, so the shown numbers stay where they are.
 */
export function afterAmountChange(
  listingId: string,
  state: AutoState,
  listing: AutoListing,
  segments: readonly AutoSegment[],
  now: number,
  next: { viewsPerStep: number | null; clicksPerStep: number | null },
): { autoViewsPerStep: number | null; autoClicksPerStep: number | null; autoViewsBase: number; autoClicksBase: number; autoBank: number; autoRunSince: number | null } {
  const soFar = autoCountsFor(listingId, state, listing, segments, now);
  return {
    autoViewsPerStep: next.viewsPerStep,
    autoClicksPerStep: next.clicksPerStep,
    autoViewsBase: soFar.views,
    autoClicksBase: soFar.clicks,
    autoBank: 0,
    autoRunSince: isRunning(state, listing) ? now : null,
  };
}

/**
 * The new auto state when the ad starts or stops running at `now`. Stopping banks the steps earned so far; starting opens a new
 * running period. Returns null when nothing changes (it already was in that state).
 */
export function afterChange(
  state: AutoState,
  before: AutoListing,
  after: AutoListing,
  segments: readonly AutoSegment[],
  now: number,
  stateAfter: AutoState = state,
): { autoBank: number; autoRunSince: number | null } | null {
  const was = isRunning(state, before);
  const will = isRunning(stateAfter, after);
  if (was === will) return null;
  const bank = was ? earnedSteps(state, before, segments, now) : Math.max(0, state.autoBank ?? 0);
  return { autoBank: bank, autoRunSince: will ? now : null };
}
