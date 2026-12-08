const HOUR_MS = 60 * 60 * 1000;

/** Ads stay live this long: 3 days (Dec 2026 rule; was 48 hours, H7.158). Set in code only; there is no setting for it. */
export const DEFAULT_AD_LIFETIME_HOURS = 72;
export const MIN_AD_LIFETIME_HOURS = 1;
export const MAX_AD_LIFETIME_HOURS = 720;

/** Clamps a value to the allowed range; anything that is not a number gets the default. */
export function clampLifetimeHours(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_AD_LIFETIME_HOURS;
  return Math.min(MAX_AD_LIFETIME_HOURS, Math.max(MIN_AD_LIFETIME_HOURS, Math.round(number)));
}

export function lifetimeMs(hours: number): number {
  return clampLifetimeHours(hours) * HOUR_MS;
}

/** The longest a promotion plan can last: 7 days (Dec 2026 rule: TOP 5 days, Super Top 7 days). A plan that runs past the end of its ad moves the ad's end to the plan's end. */
export const MAX_PLAN_HOURS = 168;

/** "5 days" for whole days of 2 or more, "1 day" for 24, else "N hours" / "1 hour": how long a plan or an ad lasts, for people. */
export function durationText(hours: number): string {
  const whole = Math.round(hours * 10) / 10;
  if (whole >= 24 && whole % 24 === 0) {
    const days = whole / 24;
    return `${days} ${days === 1 ? "day" : "days"}`;
  }
  return `${whole} ${whole === 1 ? "hour" : "hours"}`;
}
