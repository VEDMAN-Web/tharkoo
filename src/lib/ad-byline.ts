/** H22.6: the line at the top of an ad and its card: the name on the ad and the age, e.g. "Asha, 26". No name, no line. */
export function adByline(name: string | null | undefined, age: unknown): string {
  const shownAge = typeof age === "number" ? age : typeof age === "string" && /^\d{1,3}$/.test(age.trim()) ? Number(age.trim()) : NaN;
  const shownName = String(name ?? "").trim();
  if (!shownName) return "";
  return [shownName, Number.isFinite(shownAge) && shownAge > 0 ? String(shownAge) : ""].filter(Boolean).join(", ");
}
