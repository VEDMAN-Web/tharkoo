import { Types } from "mongoose";
import { cached } from "@/lib/cache";
import { connectDb } from "@/lib/db";
import { safeSearch } from "@/lib/sanitize";
import { Location, type LocationDoc, type LocationLevel } from "@/server/models";
import { TOP_CITY_SLUGS } from "@/server/seed/data";

const LEVELS: LocationLevel[] = ["country", "state", "city", "district", "locality"];

export interface LocationRow {
  _id?: Types.ObjectId;
  type: LocationLevel;
  slug: string;
  name: string;
  parentId?: Types.ObjectId | null;
  enabled?: boolean;
  order?: number;
  oldSlugs?: string[];
  popular?: boolean;
}

export interface PublicLocation {
  id: string;
  slug: string;
  name: string;
  type: LocationLevel;
  parentId: string | null;
  kind: LocationLevel;
  status: "active" | "disabled";
  stateSlug: string;
  citySlug: string;
  parentSlug: string;
  /** The country the place sits in ("" when it has none). H7.4d: the place selects scope by it. */
  countrySlug: string;
  isTop: boolean;
  sortOrder: number;
}

/** Only the fields the rows are used for. The long text fields (intro, landing, FAQs) are not read: with tens of thousands of places they cost memory on every refresh. `countryCode` is read by the country pages. */
const ROW_FIELDS = "type slug name parentId enabled order oldSlugs countryCode popular";

/**
 * H25.6: the full list (30 000+ places) comes from the cloud database and takes 25 to 60 seconds to load, and every public
 * change (an ad approved, a setting saved) clears the "locations" tag. Reloading it each time made visitors wait a minute.
 * So the list is held in memory with a small stamp (how many places, newest change). On a refresh only the stamp is read;
 * the list is loaded again only when a place was really added, changed or removed.
 */
type HeldRows = { stamp: string; rows: LocationRow[] };
const held = globalThis as typeof globalThis & { __tkLocationRows?: HeldRows };

async function locationsStamp(): Promise<string> {
  const [count, newest] = await Promise.all([
    Location.countDocuments(),
    Location.findOne().sort({ updatedAt: -1, _id: -1 }).select("_id updatedAt").lean<{ _id?: unknown; updatedAt?: Date } | null>(),
  ]);
  return `${count}:${newest?.updatedAt ? new Date(newest.updatedAt).getTime() : 0}:${String(newest?._id ?? "")}`;
}

export async function loadLocations(): Promise<LocationRow[]> {
  return cached(
    "locations:rows",
    30_000,
    async () => {
      await connectDb();
      const stamp = await locationsStamp();
      const have = held.__tkLocationRows;
      if (have && have.stamp === stamp) return have.rows;
      const rows = (await Location.find().select(ROW_FIELDS).lean()) as LocationRow[];
      held.__tkLocationRows = { stamp, rows };
      return rows;
    },
    ["locations"],
  );
}

/** H25.6: tests start from an empty memory. */
export function forgetHeldLocations(): void {
  delete held.__tkLocationRows;
}

/**
 * Lookups built once per loaded list (the list is cached for 30 s, so this runs once per refresh, not once per request).
 * Without them every call walked all rows: with 30 000+ places one visitor opening the city list cost tens of milliseconds of CPU.
 */
interface RowIndex {
  byId: Map<string, LocationRow>;
  byType: Map<LocationLevel, LocationRow[]>;
  childrenOf: Map<string, LocationRow[]>;
  /** Finished answers of `listLocations` without a search text, by "type|parentId". */
  listed: Map<string, PublicLocation[]>;
  /** City ids of a country, by country slug (see `cityIdsOfCountry`). */
  countryCities: Map<string, Types.ObjectId[]>;
}

const indexes = new WeakMap<LocationRow[], RowIndex>();

function indexOf(rows: LocationRow[]): RowIndex {
  const hit = indexes.get(rows);
  if (hit) return hit;
  const index: RowIndex = { byId: new Map(), byType: new Map(), childrenOf: new Map(), listed: new Map(), countryCities: new Map() };
  for (const row of rows) {
    index.byId.set(String(row._id), row);
    const sameType = index.byType.get(row.type);
    if (sameType) sameType.push(row);
    else index.byType.set(row.type, [row]);
    if (row.parentId) {
      const key = String(row.parentId);
      const siblings = index.childrenOf.get(key);
      if (siblings) siblings.push(row);
      else index.childrenOf.set(key, [row]);
    }
  }
  indexes.set(rows, index);
  return index;
}

function byId(rows: LocationRow[]) {
  return new Map(rows.map((row) => [String(row._id), row]));
}

const NONE: LocationRow[] = [];

function ancestors(doc: LocationRow, index: Map<string, LocationRow>) {
  const chain: LocationRow[] = [];
  const seen = new Set<string>();
  let current = doc;
  while (current.parentId) {
    const parent = index.get(String(current.parentId));
    if (!parent || seen.has(String(parent._id))) break;
    seen.add(String(parent._id));
    chain.push(parent);
    current = parent;
  }
  return chain;
}

export function presentLocation(doc: LocationRow, index = byId([doc])): PublicLocation {
  const parents = ancestors(doc, index);
  const state = parents.find((row) => row.type === "state") ?? (doc.type === "state" ? doc : undefined);
  const city = parents.find((row) => row.type === "city") ?? (doc.type === "city" ? doc : undefined);
  const country = parents.find((row) => row.type === "country") ?? (doc.type === "country" ? doc : undefined);
  const top = TOP_CITY_SLUGS as readonly string[];
  return {
    id: String(doc._id),
    slug: doc.slug,
    name: doc.name,
    type: doc.type,
    parentId: doc.parentId ? String(doc.parentId) : null,
    kind: doc.type,
    status: doc.enabled === false ? "disabled" : "active",
    stateSlug: state?.slug ?? "",
    citySlug: doc.type === "city" ? doc.slug : (city?.slug ?? ""),
    parentSlug: parents[0]?.slug ?? "",
    countrySlug: country?.slug ?? "",
    isTop: doc.type === "city" && top.includes(doc.slug),
    sortOrder: doc.order ?? 999,
  };
}

function enabled(row: LocationRow) {
  return row.enabled !== false;
}

export async function listLocations(input: { type?: LocationLevel; parentId?: string; q?: string; country?: string }) {
  await connectDb();
  const rows = await loadLocations();
  const lookup = indexOf(rows);
  const index = lookup.byId;
  const q = input.q ? safeSearch(input.q) : "";
  const pattern = q ? new RegExp(q, "i") : null;
  // With a country, the cities or the states of that country only (the other levels are not tied to a country here).
  const scoped = input.country && (input.type === "city" || input.type === "state") ? input.country : "";
  const key = `${input.type ?? ""}|${input.parentId ?? ""}|${scoped}`;
  if (!pattern) {
    const done = lookup.listed.get(key);
    if (done) return [...done];
  }
  const pool = scoped ? await countryPool(lookup, scoped, input.type as "city" | "state") : input.parentId ? (lookup.childrenOf.get(input.parentId) ?? NONE) : input.type ? (lookup.byType.get(input.type) ?? NONE) : rows;
  const list = pool
    .filter((row) => enabled(row))
    .filter((row) => (input.type ? row.type === input.type : true))
    .filter((row) => (input.parentId ? String(row.parentId ?? "") === input.parentId : true))
    .filter((row) => (pattern ? pattern.test(row.name) || pattern.test(row.slug) : true))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name))
    .map((row) => presentLocation(row, index));
  if (!pattern) lookup.listed.set(key, list);
  return pattern ? list : [...list];
}

/** The enabled cities or states of one country as rows. Empty for an unknown or disabled country. */
async function countryPool(lookup: RowIndex, countrySlug: string, type: "city" | "state"): Promise<LocationRow[]> {
  if (type === "city") {
    const ids = await cityIdsOfCountry(countrySlug);
    return ids.map((id) => lookup.byId.get(String(id))).filter((row): row is LocationRow => Boolean(row));
  }
  const country = (lookup.byType.get("country") ?? NONE).find((row) => enabled(row) && row.slug === countrySlug);
  if (!country?._id) return NONE;
  return (lookup.childrenOf.get(String(country._id)) ?? NONE).filter((row) => row.type === "state");
}

export async function childLocations(id: string) {
  await connectDb();
  if (!Types.ObjectId.isValid(id)) return null;
  const rows = await loadLocations();
  const lookup = indexOf(rows);
  const parent = lookup.byId.get(id);
  if (!parent) return null;
  return (lookup.childrenOf.get(id) ?? NONE)
    .filter((row) => enabled(row))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name))
    .map((row) => presentLocation(row, lookup.byId));
}

export interface ResolveResult {
  chain: PublicLocation[];
  redirected: boolean;
  canonicalSlugs: string[];
}

function sameParent(doc: LocationRow, parentId: Types.ObjectId | null) {
  const left = doc.parentId ? String(doc.parentId) : "";
  const right = parentId ? String(parentId) : "";
  return left === right;
}

export async function resolveLocations(slugs: string[]): Promise<ResolveResult | null> {
  await connectDb();
  const rows = await loadLocations();
  const lookup = indexOf(rows);
  const index = lookup.byId;
  const chain: PublicLocation[] = [];
  const canonicalSlugs: string[] = [];
  let parentId: Types.ObjectId | null = null;
  let redirected = false;
  for (let i = 0; i < slugs.length; i += 1) {
    const type = LEVELS[i];
    const slug = slugs[i];
    if (!type || !slug) return null;
    const pool: LocationRow[] = parentId ? (lookup.childrenOf.get(String(parentId)) ?? NONE) : (lookup.byType.get(type) ?? NONE);
    const doc: LocationRow | undefined = pool.find(
      (row) =>
        enabled(row) &&
        row.type === type &&
        sameParent(row, parentId) &&
        (row.slug === slug || (row.oldSlugs ?? []).includes(slug)),
    );
    if (!doc?._id) return null;
    if (doc.slug !== slug) redirected = true;
    canonicalSlugs.push(doc.slug);
    chain.push(presentLocation(doc, index));
    parentId = doc._id;
  }
  return { chain, redirected, canonicalSlugs };
}

export async function locationBySlug(slug: string) {
  await connectDb();
  const rows = await loadLocations();
  const index = indexOf(rows).byId;
  const doc = rows.find(
    (row) => enabled(row) && (row.slug === slug || (row.oldSlugs ?? []).includes(slug)),
  );
  return doc ? presentLocation(doc, index) : null;
}

export async function cities(limit?: number) {
  await connectDb();
  const lookup = indexOf(await loadLocations());
  const list = (lookup.byType.get("city") ?? NONE)
    .filter((row) => enabled(row))
    .map((row) => presentLocation(row, lookup.byId))
    .sort((a, b) => Number(b.isTop) - Number(a.isTop) || a.name.localeCompare(b.name));
  return limit ? list.slice(0, limit) : list;
}

export async function topCities() {
  await connectDb();
  const rows = await cities();
  const order = new Map<string, number>(TOP_CITY_SLUGS.map((slug, index) => [slug, index]));
  return rows
    .filter((row) => order.has(row.slug))
    .sort((a, b) => (order.get(a.slug) ?? 0) - (order.get(b.slug) ?? 0));
}

export async function siblingCities(stateSlug: string) {
  await connectDb();
  const lookup = indexOf(await loadLocations());
  const state = (lookup.byType.get("state") ?? NONE).find((row) => enabled(row) && row.slug === stateSlug);
  if (!state?._id) return [];
  return (lookup.childrenOf.get(String(state._id)) ?? NONE)
    .filter((row) => enabled(row) && row.type === "city")
    .map((row) => presentLocation(row, lookup.byId))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function districts(citySlug: string) {
  await connectDb();
  const lookup = indexOf(await loadLocations());
  const city = (lookup.byType.get("city") ?? NONE).find((row) => enabled(row) && row.slug === citySlug);
  if (!city?._id) return [];
  return (lookup.childrenOf.get(String(city._id)) ?? NONE)
    .filter((row) => enabled(row) && row.type === "district")
    .map((row) => presentLocation(row, lookup.byId))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The ids of every city in one enabled country (its states' cities, and cities set straight under the country).
 * An ad belongs to a country through its city, so the ads of a country are the ads whose city is in this list.
 * Empty when the country is unknown or not enabled. Built once per loaded list and kept with it.
 */
export async function cityIdsOfCountry(countrySlug: string): Promise<Types.ObjectId[]> {
  await connectDb();
  const rows = await loadLocations();
  const lookup = indexOf(rows);
  const saved = lookup.countryCities.get(countrySlug);
  if (saved) return saved;
  const country = (lookup.byType.get("country") ?? NONE).find((row) => enabled(row) && row.slug === countrySlug);
  const ids: Types.ObjectId[] = [];
  if (country?._id) {
    for (const child of lookup.childrenOf.get(String(country._id)) ?? NONE) {
      if (child.type === "city" && child._id) ids.push(child._id);
      if (child.type !== "state") continue;
      for (const city of lookup.childrenOf.get(String(child._id)) ?? NONE) {
        if (city.type === "city" && city._id) ids.push(city._id);
      }
    }
  }
  lookup.countryCities.set(countrySlug, ids);
  return ids;
}

/** The enabled cities of one country, in the order `cities()` uses (top cities first, then by name). Empty for an unknown or disabled country. */
export async function citiesOfCountry(countrySlug: string): Promise<PublicLocation[]> {
  await connectDb();
  const lookup = indexOf(await loadLocations());
  const ids = await cityIdsOfCountry(countrySlug);
  return ids
    .map((id) => lookup.byId.get(String(id)))
    .filter((row): row is LocationRow => Boolean(row) && enabled(row as LocationRow))
    .map((row) => presentLocation(row, lookup.byId))
    .sort((a, b) => Number(b.isTop) - Number(a.isTop) || a.name.localeCompare(b.name));
}

/** The enabled states of one country, by name. Empty for an unknown or disabled country. */
export async function statesOfCountry(countrySlug: string): Promise<PublicLocation[]> {
  await connectDb();
  const lookup = indexOf(await loadLocations());
  const country = (lookup.byType.get("country") ?? NONE).find((row) => enabled(row) && row.slug === countrySlug);
  if (!country?._id) return [];
  return (lookup.childrenOf.get(String(country._id)) ?? NONE)
    .filter((row) => enabled(row) && row.type === "state")
    .map((row) => presentLocation(row, lookup.byId))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The slug of the country each place sits in (walks up through its states), by place id. "" when a place has no country. */
export async function countrySlugOfPlaces(ids: readonly unknown[]): Promise<Map<string, string>> {
  await connectDb();
  const lookup = indexOf(await loadLocations());
  const out = new Map<string, string>();
  for (const id of ids) {
    const key = String(id);
    let current = lookup.byId.get(key);
    const seen = new Set<string>();
    while (current && current.type !== "country" && current.parentId && !seen.has(String(current._id))) {
      seen.add(String(current._id));
      current = lookup.byId.get(String(current.parentId));
    }
    out.set(key, current?.type === "country" ? current.slug : "");
  }
  return out;
}

export async function states() {
  await connectDb();
  const lookup = indexOf(await loadLocations());
  return (lookup.byType.get("state") ?? NONE)
    .filter((row) => enabled(row))
    .map((row) => presentLocation(row, lookup.byId))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type { LocationDoc };
