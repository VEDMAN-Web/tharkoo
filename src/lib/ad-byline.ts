/** H22.6: the line at the top of an ad and its card: the name on the ad and the age, e.g. "Asha, 26". */
export function adByline(name: string | null | undefined, age: unknown): string {
  const shownAge = typeof age === "number" ? age : typeof age === "string" && /^\d{1,3}$/.test(age.trim()) ? Number(age.trim()) : NaN;
  return [String(name ?? "").trim(), Number.isFinite(shownAge) && shownAge > 0 ? String(shownAge) : ""].filter(Boolean).join(", ");
}
