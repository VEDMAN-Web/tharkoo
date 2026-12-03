import { Types } from "mongoose";
import { connectDb } from "@/lib/db";
import { isPeopleListing, kindMaxPhotos } from "@/server/categories/kinds";
import { PEOPLE_AGE_FIELD } from "@/server/categories/people-age";
import { listSubcategories } from "@/server/categories/public";
import { adPhotoLimit } from "@/server/listings/admin-create";
import { Category, Location, type CategoryDoc } from "@/server/models";

export const PLACE_TYPES = ["country", "state", "city", "district"] as const;
export type PlaceType = (typeof PLACE_TYPES)[number];

export interface AdFormField {
  key: string;
  label: string;
  type: string;
  required: boolean;
  options: string[];
  min: number | null;
  max: number | null;
  unit: string;
  placeholder: string;
  help: string;
}

export interface AdFormCategory {
  id: string;
  name: string;
  slug: string;
  /** Photos allowed for an ad made here (the category setting, or 10). */
  photoLimit: number;
  subcategories: Array<{ id: string; name: string }>;
  fields: AdFormField[];
}

export interface AdFormPlace {
  id: string;
  type: PlaceType;
  name: string;
  parentId: string | null;
  countryCode: string;
}

export interface AdFormOptions {
  categories: AdFormCategory[];
  places: AdFormPlace[];
}

type FieldRow = NonNullable<CategoryDoc["fields"]>[number];
type CategoryRow = CategoryDoc & { _id: { toString(): string } };
type PlaceRow = { _id: { toString(): string }; type: PlaceType; name: string; parentId?: { toString(): string } | null; countryCode?: string };

function fieldOf(field: FieldRow): AdFormField {
  return {
    key: field.key,
    label: field.label,
    type: field.type,
    required: Boolean(field.required),
    options: field.options ?? [],
    min: field.min ?? null,
    max: field.max ?? null,
    unit: field.unit ?? "",
    placeholder: field.placeholder ?? "",
    help: field.help ?? "",
  };
}

function visibleFields(row: CategoryRow): AdFormField[] {
  const fields = (row.fields ?? [])
    .filter((field) => field.enabled !== false)
    .sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
    .map(fieldOf);
  // H22.5: a people category always needs an Age (18 to 99) on the server (H10.1), so the form shows the box too.
  if (isPeopleListing(row) && !(row.fields ?? []).some((field) => field.key === "age")) {
    fields.push({ ...fieldOf(PEOPLE_AGE_FIELD as FieldRow), min: PEOPLE_AGE_FIELD.min ?? 18, max: PEOPLE_AGE_FIELD.max ?? 99 });
  }
  return fields;
}

async function categoriesForForm(): Promise<AdFormCategory[]> {
  const rows = (await Category.find({ deletedAt: null, enabled: { $ne: false } }).sort({ order: 1, name: 1 }).lean()) as unknown as CategoryRow[];
  return Promise.all(
    rows.map(async (row) => {
      const id = row._id.toString();
      const subs = await listSubcategories(id);
      return {
        id,
        name: row.name,
        slug: row.slug,
        photoLimit: adPhotoLimit(row.importMaxPhotos ?? (await kindMaxPhotos(row.kind))),
        subcategories: subs.map((sub) => ({ id: sub.id, name: sub.name })),
        fields: visibleFields(row),
      };
    }),
  );
}

const toPlace = (row: PlaceRow): AdFormPlace => ({
  id: row._id.toString(),
  type: row.type,
  name: row.name,
  parentId: row.parentId ? row.parentId.toString() : null,
  countryCode: row.countryCode ?? "",
});

/** The default country of the form (the site's own country), whose places are in the form from the start. */
const FORM_DEFAULT_COUNTRY = "india";

const oid = (value: unknown) => new Types.ObjectId(String(value));

/** Every enabled place below the given places (their children, and theirs, down to the districts), as form rows. */
async function subtreeRows(rootIds: Types.ObjectId[]): Promise<PlaceRow[]> {
  const out: PlaceRow[] = [];
  let level = rootIds;
  for (let depth = 0; depth < 4 && level.length > 0; depth += 1) {
    const rows = (await Location.find({ parentId: { $in: level }, enabled: { $ne: false } }).sort({ order: 1, name: 1 }).lean()) as unknown as PlaceRow[];
    out.push(...rows);
    level = rows.filter((row) => row.type !== "district").map((row) => oid(row._id));
  }
  return out;
}

/** The enabled states, cities and districts of one country, as form rows. Empty for an unknown or disabled country. */
async function placesOfCountryRows(countryId: Types.ObjectId): Promise<PlaceRow[]> {
  return subtreeRows([countryId]);
}

/** The top of the chain above an ad's city: normally its country, or (for a place that sits under no country) its top state or city. Null when the city is not found. */
async function rootOfCity(cityId: string | null | undefined): Promise<PlaceRow | null> {
  if (!cityId || !Types.ObjectId.isValid(cityId)) return null;
  let current = (await Location.findById(cityId).lean()) as unknown as PlaceRow | null;
  for (let step = 0; current && step < 6; step += 1) {
    if (!current.parentId) return current;
    const parent = (await Location.findById(current.parentId).lean()) as unknown as PlaceRow | null;
    if (!parent) return current;
    current = parent;
  }
  return current;
}

/**
 * The places of the form. Every enabled country, but the states, cities and districts only of the default country and of the
 * country the ad is already in. A form that carried every place of every country was tens of thousands of rows and timed out.
 * Another country is loaded when it is chosen (see `loadCountryPlaces`).
 */
async function placesForForm(adCityId?: string | null): Promise<AdFormPlace[]> {
  const countries = (await Location.find({ type: "country", enabled: { $ne: false } }).sort({ order: 1, name: 1 }).lean()) as unknown as PlaceRow[];
  const wanted = new Set<string>();
  const home = countries.find((row) => (row as unknown as { slug?: string }).slug === FORM_DEFAULT_COUNTRY);
  if (home) wanted.add(home._id.toString());
  // A place that sits under no country (an old or hand-made one) is always in the form, with what is below it, so it can still be chosen.
  const loose = (await Location.find({ parentId: null, type: { $ne: "country" }, enabled: { $ne: false } }).sort({ order: 1, name: 1 }).limit(2000).lean()) as unknown as PlaceRow[];
  const root = await rootOfCity(adCityId);
  const extraRoots = root && root.type !== "country" && !loose.some((row) => String(row._id) === String(root._id)) ? [root] : [];
  if (root && root.type === "country") wanted.add(root._id.toString());
  const inside = await Promise.all(countries.filter((row) => wanted.has(row._id.toString())).map((row) => placesOfCountryRows(oid(row._id))));
  const looseRoots = [...loose, ...extraRoots];
  const belowLoose = looseRoots.length ? await subtreeRows(looseRoots.map((row) => oid(row._id))) : [];
  const seen = new Set<string>();
  const all = [...countries, ...inside.flat(), ...looseRoots, ...belowLoose].filter((row) => {
    const id = String(row._id);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return all.map(toPlace);
}

/** Everything the create-ad form needs: the categories with their fields and sub-categories, and the places (see placesForForm). */
export async function loadAdFormOptions(adCityId?: string | null): Promise<AdFormOptions> {
  await connectDb();
  return { categories: await categoriesForForm(), places: await placesForForm(adCityId) };
}

/** The states, cities and districts of one country, for the form when that country is chosen. */
export async function loadCountryPlaces(countryId: string): Promise<AdFormPlace[]> {
  await connectDb();
  if (!Types.ObjectId.isValid(countryId)) return [];
  const country = (await Location.findOne({ _id: countryId, type: "country", enabled: { $ne: false } }).select("_id").lean()) as { _id: Types.ObjectId } | null;
  if (!country) return [];
  return (await placesOfCountryRows(country._id)).map(toPlace);
}
