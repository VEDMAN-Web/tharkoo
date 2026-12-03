import { describe, expect, it } from "vitest";
import { shownWithAuto } from "@/server/analytics/shown";
import {
  afterAmountChange,
  afterChange,
  autoAmount,
  autoCountsFor,
  autoStepsFor,
  clicksBelowViews,
  validCountPair,
  clampInterval,
  clockAt,
  nextSegments,
  runningSince,
  type AutoSegment,
} from "@/server/analytics/auto-counts";

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 3, 0, 0, 0);
const live = { status: "active", publishedAt: T0 - 1000 * MIN };

describe("auto counts: the shared clock", () => {
  it("counts nothing until the admin has saved the settings once", () => {
    expect(clockAt([], T0 + 500 * MIN)).toBe(0);
    expect(autoCountsFor("a1", {}, live, [], T0 + 500 * MIN)).toEqual({ views: 0, clicks: 0 });
  });

  it("adds one step every interval while on, and stands still while off", () => {
    const first = nextSegments([], T0, { on: true, intervalMin: 50 });
    expect(clockAt(first, T0 + 100 * MIN)).toBeCloseTo(2);
    const off = nextSegments(first, T0 + 100 * MIN, { on: false, intervalMin: 50 });
    expect(clockAt(off, T0 + 100 * MIN)).toBeCloseTo(2);
    expect(clockAt(off, T0 + 900 * MIN)).toBeCloseTo(2);
    const back = nextSegments(off, T0 + 900 * MIN, { on: true, intervalMin: 50 });
    expect(clockAt(back, T0 + 950 * MIN)).toBeCloseTo(3);
  });

  it("keeps what was counted when the interval changes, and ignores a save that changes nothing", () => {
    const first = nextSegments([], T0, { on: true, intervalMin: 60 });
    const changed = nextSegments(first, T0 + 120 * MIN, { on: true, intervalMin: 30 });
    expect(clockAt(changed, T0 + 120 * MIN)).toBeCloseTo(2);
    expect(clockAt(changed, T0 + 180 * MIN)).toBeCloseTo(4);
    expect(nextSegments(changed, T0 + 200 * MIN, { on: true, intervalMin: 30 })).toHaveLength(changed.length);
  });

  it("falls back to 60 minutes for an empty or bad interval", () => {
    expect(clampInterval(undefined)).toBe(60);
    expect(clampInterval(Number.NaN)).toBe(60);
    expect(clampInterval(0)).toBe(60);
    expect(clampInterval(50)).toBe(50);
  });
});

describe("auto counts: the numbers", () => {
  it("adds 1 to 10 per step, always the same for the same ad", () => {
    expect(autoAmount("ad-1", "view", 0)).toBe(0);
    const one = autoAmount("ad-1", "view", 1);
    expect(one).toBeGreaterThanOrEqual(1);
    expect(one).toBeLessThanOrEqual(10);
    expect(autoAmount("ad-1", "view", 40)).toBe(autoAmount("ad-1", "view", 40));
    for (let steps = 1; steps <= 60; steps += 1) {
      const gain = autoAmount("ad-1", "click", steps) - autoAmount("ad-1", "click", steps - 1);
      expect(gain).toBeGreaterThanOrEqual(1);
      expect(gain).toBeLessThanOrEqual(10);
    }
  });

  it("gives views and clicks different numbers, and different ads different numbers", () => {
    expect(autoAmount("ad-1", "view", 30)).not.toBe(autoAmount("ad-1", "click", 30));
    expect(autoAmount("ad-1", "view", 30)).not.toBe(autoAmount("ad-2", "view", 30));
  });

  it("never goes down as time passes", () => {
    const segments = nextSegments([], T0, { on: true, intervalMin: 50 });
    let last = 0;
    for (let m = 0; m <= 3000; m += 17) {
      const now = autoCountsFor("ad-1", {}, live, segments, T0 + m * MIN);
      expect(now.views).toBeGreaterThanOrEqual(last);
      last = now.views;
    }
    expect(last).toBeGreaterThan(0);
  });
});

describe("auto counts: pause, switch off, resume (the number must carry on, not jump)", () => {
  const segments: AutoSegment[] = nextSegments([], T0, { on: true, intervalMin: 50 });
  const at = (m: number) => T0 + m * MIN;

  it("an ad that went live before the clock started earns steps from the clock's start", () => {
    expect(runningSince({}, live)).toBe(live.publishedAt);
    expect(autoStepsFor({}, live, segments, at(500))).toBe(10);
  });

  it("a paused ad stops earning, and starts again from where it stopped", () => {
    let state: Record<string, unknown> = {};
    const before = autoCountsFor("ad-1", state, live, segments, at(500));
    // Paused at minute 500.
    const stop = afterChange(state, live, { ...live, status: "paused" }, segments, at(500));
    expect(stop).not.toBeNull();
    state = { autoBank: stop!.autoBank, autoRunSince: stop!.autoRunSince };
    const paused = { ...live, status: "paused" };
    expect(autoCountsFor("ad-1", state, paused, segments, at(500))).toEqual(before);
    expect(autoCountsFor("ad-1", state, paused, segments, at(5000))).toEqual(before);
    // Turned on again at minute 5000.
    const start = afterChange(state, paused, live, segments, at(5000));
    state = { autoBank: start!.autoBank, autoRunSince: start!.autoRunSince };
    expect(autoCountsFor("ad-1", state, live, segments, at(5000))).toEqual(before);
    const later = autoCountsFor("ad-1", state, live, segments, at(5100));
    expect(later.views).toBeGreaterThan(before.views);
    expect(autoStepsFor(state, live, segments, at(5100))).toBe(12);
  });

  it("the ad's own switch works the same way", () => {
    const stop = afterChange({}, live, live, segments, at(500), { autoOff: true });
    expect(stop).not.toBeNull();
    const state = { autoOff: true, autoBank: stop!.autoBank, autoRunSince: stop!.autoRunSince };
    expect(autoStepsFor(state, live, segments, at(9000))).toBe(10);
    const start = afterChange(state, live, live, segments, at(9000), { autoOff: false });
    const on = { autoOff: false, autoBank: start!.autoBank, autoRunSince: start!.autoRunSince };
    expect(autoStepsFor(on, live, segments, at(9000))).toBe(10);
    expect(autoStepsFor(on, live, segments, at(9100))).toBe(12);
  });

  it("the overall switch freezes every ad, and they carry on when it is turned on again", () => {
    const off = nextSegments(segments, at(500), { on: false, intervalMin: 50 });
    expect(autoStepsFor({}, live, off, at(500))).toBe(10);
    expect(autoStepsFor({}, live, off, at(8000))).toBe(10);
    const on = nextSegments(off, at(8000), { on: true, intervalMin: 50 });
    expect(autoStepsFor({}, live, on, at(8000))).toBe(10);
    expect(autoStepsFor({}, live, on, at(8100))).toBe(12);
  });

  it("changes nothing when an ad stays in the state it was in", () => {
    expect(afterChange({}, live, live, segments, at(10))).toBeNull();
    expect(afterChange({}, { status: "paused" }, { status: "expired" }, segments, at(10))).toBeNull();
  });
});

describe("auto counts: a fixed amount per step for one ad", () => {
  const segments: AutoSegment[] = nextSegments([], T0, { on: true, intervalMin: 50 });
  const at = (m: number) => T0 + m * MIN;

  it("adds exactly that amount every step, views and clicks apart", () => {
    const state = { autoViewsPerStep: 5, autoClicksPerStep: 2 };
    expect(autoCountsFor("ad-1", state, live, segments, at(500))).toEqual({ views: 50, clicks: 20 });
    expect(autoCountsFor("ad-1", state, live, segments, at(49))).toEqual({ views: 0, clicks: 0 });
  });

  it("one side can be fixed while the other stays random", () => {
    const now = autoCountsFor("ad-1", { autoViewsPerStep: 5 }, live, segments, at(500));
    expect(now.views).toBe(50);
    // The random clicks are a part of each step's views, so they stay fewer than the 50 views.
    expect(now.clicks).toBeGreaterThanOrEqual(0);
    expect(now.clicks).toBeLessThan(50);
    expect(autoCountsFor("ad-1", { autoViewsPerStep: 5 }, live, segments, at(500))).toEqual(now);
  });

  it("changing the amount keeps the numbers shown and counts the new amount from then on", () => {
    const before = autoCountsFor("ad-1", {}, live, segments, at(500));
    const changed = afterAmountChange("ad-1", {}, live, segments, at(500), { viewsPerStep: 5, clicksPerStep: 2 });
    const state = { ...changed };
    expect(autoCountsFor("ad-1", state, live, segments, at(500))).toEqual(before);
    expect(autoCountsFor("ad-1", state, live, segments, at(600))).toEqual({ views: before.views + 10, clicks: before.clicks + 4 });
    // And back to random: the numbers still do not move at the moment of the change.
    const back = afterAmountChange("ad-1", state, live, segments, at(600), { viewsPerStep: null, clicksPerStep: null });
    expect(autoCountsFor("ad-1", back, live, segments, at(600))).toEqual({ views: before.views + 10, clicks: before.clicks + 4 });
    expect(autoCountsFor("ad-1", back, live, segments, at(700)).views).toBeGreaterThan(before.views + 10);
  });

  it("a paused ad with a fixed amount stops and carries on from where it stopped", () => {
    const paused = { ...live, status: "paused" };
    let state: Record<string, unknown> = { autoViewsPerStep: 5, autoClicksPerStep: 2 };
    const stop = afterChange(state, live, paused, segments, at(500))!;
    state = { ...state, autoBank: stop.autoBank, autoRunSince: stop.autoRunSince };
    expect(autoCountsFor("ad-1", state, paused, segments, at(9000))).toEqual({ views: 50, clicks: 20 });
    const start = afterChange(state, paused, live, segments, at(9000))!;
    state = { ...state, autoBank: start.autoBank, autoRunSince: start.autoRunSince };
    expect(autoCountsFor("ad-1", state, live, segments, at(9050))).toEqual({ views: 55, clicks: 22 });
  });

  it("an amount of 0 adds nothing", () => {
    expect(autoCountsFor("ad-1", { autoViewsPerStep: 0, autoClicksPerStep: 0 }, live, segments, at(500))).toEqual({ views: 0, clicks: 0 });
  });
});

describe("auto counts: views stay above clicks", () => {
  const segments: AutoSegment[] = nextSegments([], T0, { on: true, intervalMin: 50 });
  const at = (m: number) => T0 + m * MIN;

  it("the automatic clicks are always fewer than the automatic views, for any ad and any number of steps", () => {
    for (let a = 0; a < 200; a += 1) {
      for (const minutes of [50, 500, 5000, 40000]) {
        const now = autoCountsFor(`ad-${a}`, {}, live, segments, at(minutes));
        expect(now.clicks, `ad-${a} after ${minutes} min`).toBeLessThan(now.views);
      }
    }
  });

  it("holds step by step too, not only in the end", () => {
    for (let a = 0; a < 30; a += 1) {
      for (let m = 50; m <= 20000; m += 50) {
        const now = autoCountsFor(`ad-${a}`, {}, live, segments, at(m));
        expect(now.clicks).toBeLessThan(now.views);
      }
    }
  });

  it("holds with a fixed number of views per step and random clicks", () => {
    for (const perStep of [1, 2, 5, 10]) {
      const now = autoCountsFor("ad-7", { autoViewsPerStep: perStep }, live, segments, at(5000));
      expect(now.views).toBe(perStep * 100);
      expect(now.clicks).toBeLessThan(now.views);
    }
  });

  it("keeps clicks below views whatever the numbers are (a last safety for numbers set by hand)", () => {
    expect(clicksBelowViews({ views: 10, clicks: 4 })).toEqual({ views: 10, clicks: 4 });
    expect(clicksBelowViews({ views: 76, clicks: 84 })).toEqual({ views: 76, clicks: 75 });
    expect(clicksBelowViews({ views: 10, clicks: 10 })).toEqual({ views: 10, clicks: 9 });
    expect(clicksBelowViews({ views: 0, clicks: 3 })).toEqual({ views: 0, clicks: 0 });
    expect(clicksBelowViews({ views: 0, clicks: 0 })).toEqual({ views: 0, clicks: 0 });
  });

  it("the card numbers never show clicks above views, with or without the automatic clock (the 72 views / 88 clicks seen on a card)", () => {
    const ad = { listingId: "ad-9", listing: live, now: at(500) };
    const heavy = { realViews: 72, realClicks: 88 };
    expect(shownWithAuto(heavy, { ...ad, segments: [] })).toEqual({ views: 72, clicks: 71 });
    const withClock = shownWithAuto(heavy, { ...ad, segments });
    expect(withClock.clicks).toBeLessThan(withClock.views);
    const set = { viewsSet: 76, viewsRealAtSet: 0, clicksSet: 84, clicksRealAtSet: 0 };
    expect(shownWithAuto(set, { ...ad, segments: [] })).toEqual({ views: 76, clicks: 75 });
  });

  it("accepts a pair only when clicks are fewer than views, or both are 0", () => {
    expect(validCountPair(65, 20)).toBe(true);
    expect(validCountPair(1, 0)).toBe(true);
    expect(validCountPair(0, 0)).toBe(true);
    expect(validCountPair(5, 5)).toBe(false);
    expect(validCountPair(5, 9)).toBe(false);
    expect(validCountPair(0, 1)).toBe(false);
  });
});
