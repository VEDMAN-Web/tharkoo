import { publicSellerName } from "@/lib/seller-name";
import { HOME_AD_STATUSES } from "@/lib/home-ads";
import { Types, type QueryFilter } from "mongoose";
import { cached } from "@/lib/cache";
import { connectDb } from "@/lib/db";
import type { ListingDoc as LegacyListing } from "@/lib/models";
import { listingPhotos } from "@/lib/media";
import { demoOwnerId, DEMO_SLUG, isDemoAd } from "@/server/listings/demo-ads";
import { adPhotoUrl } from "@/server/media/photo-url";
import { onlineOwnerIds } from "@/server/availability/listings";
import { firstAdVideos } from "@/server/media/video";
import {
  Category,
  Listing,
  MediaAsset,
  User,
  PromotionOrder,
  PromotionProduct,
  type CategoryDoc,
  type ListingDoc,
  type MediaStatus,
} from "@/server/models";
import { DEFAULT_COUNTRY_SLUG } from "@/server/locations/country-scope";
import { cityIdsOfCountry, countrySlugOfPlaces, loadLocations, type LocationRow } from "@/server/locations/service";
import {
  applyPins,
  isPinActive,
  compareRank,
  loadActivePins,
  loadRankSettings,
  pinScopeOf,
  rankScore,
  type RankPromotion,
  type RankSettings,
} from "@/server/ranking";
import { adAddress } from "@/lib/ad-address";
import { publicView } from "@/server/listings/service";
import { pickLimitsByCategory } from "@/server/fields/service";
import { kindFor } from "@/server/categories/kind";
import { TOP_CITY_SLUGS } from "@/server/seed/data";

const TIER: Record<string, number> = {
  star: 80,
  "super-top": 70,
  flash: 60,
  top: 50,
  highlight: 40,
  new: 30,
  "auto-boost": 20,
  free: 0,
};

const VARIANT: Record<string, string> = {
  star: "star",
  "super-top": "supertop",
  flash: "flash",
  top: "top",
  highlight: "highlight",
  new: "new",
  "auto-boost": "free",
  free: "free",
};

export interface ListingQuery {
  q?: string;
  categorySlug?: string;
  citySlug?: string;
  stateSlug?: string;
  districtSlug?: string;
  areaSlug?: string;
  placeSlug?: string;
  /** Only ads whose city is in this country. Left out for the default country, which shows everything as before. */
  countrySlug?: string;
  verified?: boolean;
  badge?: string;
  photos?: boolean;
  tag?: string;
  /** Field picks: a list for pick-one and pick-many, a min and max for a number range (H7.4b). */
  attributes?: Record<string, string | number | boolean | string[] | { min?: number; max?: number }>;
  /** H7.4b: only ads with a verified video tour. */
  video?: boolean;
  /** H7.8: only ads whose seller is Online now (see onlineOwnerIds). */
  online?: boolean;
  sort?: "ranked" | "fresh";
  /** Ads of verified, or of online, sellers come first inside the chosen order. */
  prefer?: "verified" | "online";
  page?: number;
  pageSize?: number;
  excludeStar?: boolean;
  starOnly?: boolean;
  excludeSlug?: string;
  /** Only ads an admin chose for the Home page row. */
  homeChosen?: boolean;
  slug?: string;
  /** Unsaved ordering settings for the admin preview; normal callers leave it out. */
  rank?: RankSettings;
}

interface Row {
  _id: Types.ObjectId;
  ownerId?: Types.ObjectId;
  status: string;
  categoryId: Types.ObjectId;
  stateId?: Types.ObjectId;
  cityId?: Types.ObjectId;
  districtId?: Types.ObjectId;
  localityId?: Types.ObjectId;
  title: string;
  slug?: string;
  /** H16.2: the ad code that ends its public address. */
  code?: string;
  description: string;
  price?: number;
  attributes?: Record<string, unknown>;
  mediaIds?: Types.ObjectId[];
  coverMediaId?: Types.ObjectId;
  badges?: string[];
  qualityScore?: number;
  publishedAt?: Date;
  expiresAt?: Date;
  seoNoindex?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
  bumpedAt?: Date;
  videoVerifiedUntil?: Date | null;
}

export interface PublicHit {
  id: string | null;
  slug: string | null;
  /** H16.2: the public address of the ad, left out while it has no code, category or city. */
  address?: string;
  title: string;
  description: string;
  status: string;
  categoryId: string | null;
  stateId: string | null;
  cityId: string | null;
  districtId: string | null;
  localityId: string | null;
  attributes: Record<string, unknown>;
  /** Asking price in whole rupees, or null when the ad has none. */
  price: number | null;
  mediaIds: string[];
  coverMediaId: string | null;
  badges: string[];
  qualityScore: number;
  publishedAt: string | null;
  expiresAt: string | null;
  seoNoindex: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  categorySlug: string;
  stateSlug: string;
  citySlug: string;
  districtSlug: string;
  place: string;
  publicId: string;
  photos: string[];
  verified: boolean;
  variant: string;
  lastBumpedAt: string | null;
  displayName: string;
  age?: number;
}

export interface SearchFacets {
  categories: { slug: string; count: number }[];
  cities: { slug: string; count: number }[];
}

export interface SearchResult {
  hits: PublicHit[];
  legacy: LegacyListing[];
  total: number;
  /** H17.1: the same list without the sample (demo) ads; the words and numbers of a page use this one. */
  realTotal: number;
  facets: SearchFacets;
}

export function cleanQuery(q: string) {
  return q
    .trim()
    .slice(0, 200)
    .replace(/[^a-zA-Z0-9\s-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SYNONYMS: Record<string, string[]> = {
  flat: ["apartment", "rent", "rental", "house"],
  apartment: ["flat", "rent", "rental"],
  rent: ["rental", "flat", "apartment"],
  rental: ["rent", "flat", "apartment"],
  house: ["flat", "apartment"],
  job: ["jobs", "hiring", "vacancy", "vacancies"],
  jobs: ["job", "hiring", "vacancy", "vacancies"],
  hiring: ["job", "jobs", "vacancy", "vacancies"],
  vacancy: ["job", "jobs", "hiring", "vacancies"],
  vacancies: ["job", "jobs", "hiring", "vacancy"],
};

function stemToken(token: string) {
  const out = new Set<string>([token]);
  if (token.length > 3 && token.endsWith("s")) out.add(token.slice(0, -1));
  else if (token.length > 2) out.add(`${token}s`);
  return out;
}

/** One group per query token. Each group is the token plus a light stem and synonyms. */
export function expandSearchTerms(q: string) {
  const cleaned = cleanQuery(q).toLowerCase();
  if (!cleaned) return [] as string[][];
  return cleaned
    .split(" ")
    .filter(Boolean)
    .map((token) => {
      const alts = stemToken(token);
      for (const word of [...alts]) {
        for (const extra of SYNONYMS[word] || []) alts.add(extra);
      }
      return [...alts];
    });
}

export function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function searchTextMatch(
  q: string,
  categories: { _id?: Types.ObjectId; slug: string; name?: string }[],
  locations: { _id?: Types.ObjectId; slug: string; name?: string; type?: string }[],
) {
  const groups = expandSearchTerms(q);
  if (!groups.length) return null;
  const words = new Set(groups.flat());
  const categoryIds = categories
    .filter((row) => words.has(row.slug.toLowerCase()) || words.has((row.name || "").toLowerCase()))
    .map((row) => row._id)
    .filter((id): id is Types.ObjectId => Boolean(id));
  const cityIds = locations
    .filter(
      (row) =>
        row.type === "city" &&
        (words.has(row.slug.toLowerCase()) || words.has((row.name || "").toLowerCase())),
    )
    .map((row) => row._id)
    .filter((id): id is Types.ObjectId => Boolean(id));
  const clauses = groups.map((alts) => {
    const pattern = new RegExp(alts.map(escapeRegExp).join("|"), "i");
    return { $or: [{ title: pattern }, { description: pattern }] };
  });
  const text = clauses.length === 1 ? clauses[0] : { $and: clauses };
  const or: Record<string, unknown>[] = [text];
  if (categoryIds.length) or.push({ categoryId: { $in: categoryIds } });
  if (cityIds.length) or.push({ cityId: { $in: cityIds } });
  return or.length === 1 ? or[0] : { $or: or };
}

export async function loadCategories() {
  return cached(
    "categories:rows",
    30_000,
    async () => {
      await connectDb();
      return Category.find().lean();
    },
    ["categories"],
  );
}

function matchSlug(row: { slug: string; oldSlugs?: string[] }, slug: string) {
  return row.slug === slug || (row.oldSlugs ?? []).includes(slug);
}

function bestCode(promotions: readonly RankPromotion[], now: Date) {
  const nowMs = now.getTime();
  let code = "";
  let tier = 0;
  for (const promotion of promotions) {
    if (promotion.status !== "active") continue;
    if (promotion.startsAt && new Date(promotion.startsAt).getTime() > nowMs) continue;
    const end = promotion.endsAt ? new Date(promotion.endsAt).getTime() : 0;
    if (!promotion.endsAt || end <= nowMs) continue;
    const rank = TIER[promotion.code.trim().toLowerCase()] ?? 0;
    if (rank > tier) {
      tier = rank;
      code = promotion.code;
    }
  }
  return code;
}

async function promotionsFor(ids: Types.ObjectId[], now: Date) {
  if (ids.length === 0) return new Map<string, RankPromotion[]>();
  const orders = await PromotionOrder.find({
    listingId: { $in: ids },
    status: "active",
    startsAt: { $lte: now },
    endsAt: { $gt: now },
  }).lean();
  const productIds = [...new Set(orders.map((order) => String(order.productId)))];
  const products = await PromotionProduct.find({ _id: { $in: productIds } }).select("code").lean();
  const codeById = new Map(products.map((product) => [String(product._id), product.code]));
  const byListing = new Map<string, RankPromotion[]>();
  for (const order of orders) {
    const code = codeById.get(String(order.productId));
    if (!code) continue;
    const list = byListing.get(String(order.listingId)) ?? [];
    list.push({ code, status: order.status, startsAt: order.startsAt, endsAt: order.endsAt });
    byListing.set(String(order.listingId), list);
  }
  return byListing;
}

const PUBLIC_PHOTO_STATUSES: MediaStatus[] = ["cleared"];
const OWNER_PHOTO_STATUSES: MediaStatus[] = ["cleared", "scanning"];

async function photoMap(docs: Row[], statuses: MediaStatus[]) {
  const ids = docs.flatMap((doc) => doc.mediaIds ?? []);
  const map = new Map<string, string[]>();
  if (ids.length === 0) return map;
  const assets = await MediaAsset.find({ _id: { $in: ids }, kind: "image", status: { $in: statuses } }).select("objectKey").lean();
  const url = new Map(assets.map((asset) => [String(asset._id), adPhotoUrl(asset.objectKey)]));
  for (const doc of docs) {
    const photos = (doc.mediaIds ?? []).map((id) => url.get(String(id))).filter((value): value is string => Boolean(value));
    map.set(String(doc._id), photos);
  }
  return map;
}

function publicIdOf(slug: string | undefined, id: string) {
  const suffix = slug?.split("-").pop();
  if (suffix && suffix.length >= 4 && suffix !== slug) return suffix;
  return id.slice(-6);
}

function ageOf(attributes?: Record<string, unknown>) {
  const age = attributes?.age;
  return typeof age === "number" ? age : undefined;
}

/** A usable asking price, or null for a missing, zero, negative or non-numeric one. */
export function cleanPrice(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function detailRows(attributes?: Record<string, unknown>) {
  if (!attributes) return [];
  return Object.entries(attributes)
    .filter(([key, value]) => key !== "age" && key !== "nickname" && (typeof value === "string" || typeof value === "number") && String(value).trim())
    .slice(0, 8)
    .map(([key, value]) => ({ label: key.replace(/[-_]/g, " "), value: String(value) }));
}

/** The cities that have a live ad and sit in a country other than this one. Usually none. Kept for a minute (and cleared with the ads). */
async function adCitiesOutsideCountry(countrySlug: string): Promise<Types.ObjectId[]> {
  return cached(
    `ad-cities-outside:${countrySlug}`,
    60_000,
    async () => {
      await connectDb();
      const withAds = (await Listing.distinct("cityId", { status: "active" })).filter((id): id is Types.ObjectId => Boolean(id));
      const countries = await countrySlugOfPlaces(withAds);
      return withAds.filter((id) => {
        const owner = countries.get(String(id));
        return Boolean(owner) && owner !== countrySlug;
      });
    },
    ["listings", "locations"],
  );
}

export async function buildFilter(input: ListingQuery): Promise<QueryFilter<ListingDoc> | null> {
  await connectDb();
  const [categories, locations] = await Promise.all([loadCategories(), loadLocations()]);
  const filter: Record<string, unknown> = { status: "active", $nor: [{ expiresAt: { $lte: new Date() } }] };
  if (input.categorySlug) {
    const category = categories.find(
      (row) => row.enabled !== false && !row.deletedAt && matchSlug(row, input.categorySlug ?? ""),
    );
    if (!category?._id) return null;
    filter.categoryId = category._id;
  }
  const loc = (slug: string | undefined, type: LocationRow["type"]) =>
    slug
      ? locations.find((row) => row.enabled !== false && row.type === type && matchSlug(row, slug))
      : undefined;
  if (input.citySlug) {
    const city = loc(input.citySlug, "city");
    if (!city?._id) return null;
    filter.cityId = city._id;
  } else if (input.countrySlug === DEFAULT_COUNTRY_SLUG) {
    // The default country keeps every ad except those placed in another country's city. While no such ad exists there is no extra condition.
    const outside = await adCitiesOutsideCountry(input.countrySlug);
    if (outside.length) filter.cityId = { $nin: outside };
  } else if (input.countrySlug) {
    const cityIds = await cityIdsOfCountry(input.countrySlug);
    if (cityIds.length === 0) return null;
    filter.cityId = { $in: cityIds };
  }
  if (input.stateSlug) {
    const state = loc(input.stateSlug, "state");
    if (!state?._id) return null;
    filter.stateId = state._id;
  }
  if (input.districtSlug) {
    const district = loc(input.districtSlug, "district");
    if (!district?._id) return null;
    filter.districtId = district._id;
  }
  if (input.areaSlug) {
    const area = locations.find(
      (row) =>
        row.enabled !== false &&
        (row.type === "district" || row.type === "locality") &&
        matchSlug(row, input.areaSlug ?? ""),
    );
    if (!area?._id) return null;
    if (area.type === "district") filter.districtId = area._id;
    else filter.localityId = area._id;
  }
  if (input.placeSlug) {
    const matches = locations.filter(
      (row) =>
        row.enabled !== false &&
        (row.type === "city" || row.type === "state" || row.type === "district") &&
        matchSlug(row, input.placeSlug ?? ""),
    );
    if (matches.length === 0) return null;
    filter.$or = matches.map((row) => {
      if (row.type === "city") return { cityId: row._id };
      if (row.type === "state") return { stateId: row._id };
      return { districtId: row._id };
    });
  }
  const badges: string[] = [];
  if (input.verified) badges.push("verified");
  if (input.badge && !badges.includes(input.badge)) badges.push(input.badge);
  if (badges.length === 1) filter.badges = badges[0];
  if (badges.length > 1) filter.badges = { $all: badges };
  if (input.photos) filter["mediaIds.0"] = { $exists: true };
  if (input.video) filter.videoVerifiedUntil = { $gt: new Date() };
  // H7.8: "Online now" joins the seller's presence in the query, so it always matches the badge on the card.
  if (input.online) {
    const owners = (await onlineOwnerIds()).filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id));
    filter.ownerId = { $in: owners };
  }
  if (input.tag && /^[a-z0-9-]{1,40}$/.test(input.tag)) filter["attributes.tag"] = input.tag;
  if (input.slug) filter.slug = input.slug;
  else {
    filter.feedHidden = { $ne: true };
    if (input.homeChosen) {
      // H25.7: the admin's chosen home ads stay on the home page after they expire.
      filter.homeShow = true;
      filter.status = { $in: [...HOME_AD_STATUSES] };
      delete filter.$nor;
    }
    if (input.excludeSlug) filter.slug = { $ne: input.excludeSlug };
  }
  if (input.attributes && Object.keys(input.attributes).length > 0) {
    const category = input.categorySlug
      ? categories.find((row) => matchSlug(row, input.categorySlug ?? ""))
      : undefined;
    const allowed = category
      ? new Set(
          (category.fields ?? [])
            .filter((field) => field.filterable !== false && field.enabled !== false)
            .map((field) => field.key),
        )
      : null;
    const types = new Map((category?.fields ?? []).map((field) => [field.key, String(field.type)]));
    for (const [key, value] of Object.entries(input.attributes)) {
      if (!/^[a-z0-9-]{1,40}$/.test(key)) continue;
      if (allowed && !allowed.has(key)) continue;
      const path = `attributes.${key}`;
      if (typeof value === "object" && !Array.isArray(value)) {
        // A number range: min and max, either optional.
        const bounds: Record<string, number> = {};
        if (typeof value.min === "number" && Number.isFinite(value.min)) bounds.$gte = value.min;
        if (typeof value.max === "number" && Number.isFinite(value.max)) bounds.$lte = value.max;
        if (Object.keys(bounds).length > 0) filter[path] = bounds;
        continue;
      }
      // A yes/no field: the chip "1" means the ad has it set.
      const type = types.get(key);
      if (type === "boolean" || type === "bool") {
        if (Array.isArray(value) && value.includes("1")) filter[path] = true;
        continue;
      }
      if (Array.isArray(value)) filter[path] = { $in: value.map(String) };
      else filter[path] = value;
    }
  }
  return filter as QueryFilter<ListingDoc>;
}

const RANK_FIELDS = "slug badges bumpedAt publishedAt mediaIds categoryId cityId ownerId";

async function findRows(filter: QueryFilter<ListingDoc>, q?: string): Promise<Row[]> {
  const text = q ? cleanQuery(q) : "";
  if (!text) return Listing.find(filter).select(RANK_FIELDS).lean() as Promise<Row[]>;
  const [categories, locations] = await Promise.all([loadCategories(), loadLocations()]);
  const textMatch = searchTextMatch(text, categories, locations);
  if (!textMatch) return Listing.find(filter).select(RANK_FIELDS).lean() as Promise<Row[]>;
  if (filter.$or) {
    const { $or, ...rest } = filter;
    return (await Listing.find({ ...rest, $and: [{ $or }, textMatch] }).select(RANK_FIELDS).lean()) as Row[];
  }
  return (await Listing.find({ ...filter, ...textMatch }).select(RANK_FIELDS).lean()) as Row[];
}

async function fullRows(light: Row[]): Promise<Row[]> {
  if (light.length === 0) return [];
  const rows = (await Listing.find({ _id: { $in: light.map((doc) => doc._id) } }).lean()) as Row[];
  const byId = new Map(rows.map((row) => [String(row._id), row]));
  return light.flatMap((doc) => {
    const row = byId.get(String(doc._id));
    return row ? [row] : [];
  });
}

function facetsFrom(docs: Row[], categoryRows: { _id?: Types.ObjectId; slug: string }[], locationRows: LocationRow[]): SearchFacets {
  const categorySlugs = new Map(categoryRows.map((row) => [String(row._id), row.slug]));
  const locationSlugs = new Map(locationRows.map((row) => [String(row._id), row.slug]));
  const categories = new Map<string, number>();
  const cities = new Map<string, number>();
  for (const doc of docs) {
    const category = doc.categoryId ? categorySlugs.get(String(doc.categoryId)) : "";
    const city = doc.cityId ? locationSlugs.get(String(doc.cityId)) : "";
    if (category) categories.set(category, (categories.get(category) ?? 0) + 1);
    if (city) cities.set(city, (cities.get(city) ?? 0) + 1);
  }
  const pack = (map: Map<string, number>) =>
    [...map.entries()]
      .map(([slug, count]) => ({ slug, count }))
      .sort((a, b) => b.count - a.count || a.slug.localeCompare(b.slug));
  return { categories: pack(categories), cities: pack(cities) };
}

export function trustMarks(status: string | undefined, verified: boolean, photos: number, people: boolean) {
  const marks: string[] = [];
  if (status === "approved" || verified) marks.push("ID verified");
  if (people && marks.includes("ID verified")) marks.push("Age verified");
  if (photos > 0 && marks.includes("ID verified")) marks.push("Photo verified");
  return marks;
}

export async function presentRows(docs: Row[], promotions: Map<string, RankPromotion[]>, now: Date, options: { ownerView?: boolean } = {}) {
  await connectDb();
  const ownerIds = [...new Set(docs.map((doc) => (doc.ownerId ? String(doc.ownerId) : "")).filter(Boolean))];
  const [categories, locations, photos, people, videos] = await Promise.all([
    loadCategories(),
    loadLocations(),
    photoMap(docs, options.ownerView ? OWNER_PHOTO_STATUSES : PUBLIC_PHOTO_STATUSES),
    ownerIds.length
      ? User.find({ _id: { $in: ownerIds } }).select("verificationStatus email displayName").lean<{ _id: Types.ObjectId; verificationStatus?: string; email?: string; displayName?: string }[]>()
      : Promise.resolve([]),
    firstAdVideos(docs.map((doc) => String(doc._id))).catch(() => new Map<string, never>()),
  ]);
  const peopleById = new Map(people.map((person) => [String(person._id), person]));
  const categoryById = new Map(categories.map((row) => [String(row._id), row]));
  const locationById = new Map(locations.map((row) => [String(row._id), row]));
  const hits: PublicHit[] = [];
  const legacy: LegacyListing[] = [];
  for (const doc of docs) {
    const id = String(doc._id);
    const view = publicView(doc as ListingDoc);
    const category = doc.categoryId ? categoryById.get(String(doc.categoryId)) : undefined;
    const state = doc.stateId ? locationById.get(String(doc.stateId)) : undefined;
    const city = doc.cityId ? locationById.get(String(doc.cityId)) : undefined;
    const district = doc.districtId ? locationById.get(String(doc.districtId)) : undefined;
    const categorySlug = category?.slug ?? "";
    const stateSlug = state?.slug ?? "";
    const citySlug = city?.slug ?? "";
    const districtSlug = district?.slug ?? "";
    const place = district?.name || city?.name || "";
    const code = bestCode(promotions.get(id) ?? [], now);
    const variant = VARIANT[code.trim().toLowerCase()] ?? "free";
    const person = doc.ownerId ? peopleById.get(String(doc.ownerId)) : undefined;
    const isSample = isDemoAd(person?.email, doc.slug ?? undefined);
    // H17.1: a sample ad is not verified by anyone, so it never carries a verified badge or a trust mark.
    const verified = !isSample && doc.badges?.includes("verified") === true;
    const bumped = doc.bumpedAt ? new Date(doc.bumpedAt) : doc.publishedAt;
    const publicId = publicIdOf(doc.slug, id);
    const address = doc.code && categorySlug && citySlug && doc.title ? adAddress({ categorySlug, citySlug, title: doc.title, code: doc.code }) : undefined;
    const photoList = listingPhotos(categorySlug, publicId, photos.get(id) ?? [], isDemoAd(person?.email, doc.slug));
    const people = category?.kind === "people" || kindFor(categorySlug, category?.fields) === "people";
    const trust = isSample ? [] : trustMarks(person?.verificationStatus, verified, photoList.length, people);
    const age = ageOf(doc.attributes);
    const price = cleanPrice(doc.price);
    const video = videos.get(id);
    hits.push({
      ...view,
      price,
      categorySlug,
      stateSlug,
      citySlug,
      districtSlug,
      place,
      publicId,
      ...(address ? { address } : {}),
      photos: photoList,
      verified,
      variant,
      lastBumpedAt: bumped ? new Date(bumped).toISOString() : null,
      displayName: doc.title,
      ...(age !== undefined ? { age } : {}),
    });
    legacy.push({
      slug: doc.slug,
      publicId,
      ...(address ? { address } : {}),
      title: doc.title,
      description: doc.description,
      displayName: doc.title,
      posterName: (doc as { nickname?: string }).nickname?.trim() || (isSample ? "" : publicSellerName(person?.displayName)),
      age,
      categorySlug,
      stateSlug,
      citySlug,
      districtSlug,
      place,
      photos: photoList,
      details: detailRows(doc.attributes),
      variant,
      verified,
      trust,
      sample: isSample,
      lastBumpedAt: bumped ? new Date(bumped) : undefined,
      publishedAt: doc.publishedAt,
      videoVerifiedUntil: doc.videoVerifiedUntil ?? null,
      ...(video ? { videoUrl: video.url, ...(video.posterUrl ? { videoPoster: video.posterUrl } : {}) } : {}),
      status: "live",
    });
  }
  return { hits, legacy };
}

export async function queryListings(input: ListingQuery): Promise<SearchResult> {
  await connectDb();
  const filter = await buildFilter(input);
  const page = Math.max(1, input.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, input.pageSize ?? 20));
  if (!filter) return { hits: [], legacy: [], total: 0, realTotal: 0, facets: { categories: [], cities: [] } };
  const docs = await findRows(filter, input.q);
  const now = new Date();
  const promotions = await promotionsFor(
    docs.map((doc) => doc._id),
    now,
  );
  const settings = input.rank ?? (await loadRankSettings());
  const ranked = docs
    .map((doc) => {
      const promos = promotions.get(String(doc._id)) ?? [];
      return {
        doc,
        promos,
        score: rankScore(
          {
            badges: doc.badges,
            bumpedAt: doc.bumpedAt,
            publishedAt: doc.publishedAt,
            hasPhoto: (doc.mediaIds?.length ?? 0) > 0,
          },
          promos,
          now,
          settings,
        ),
        code: bestCode(promos, now).trim().toLowerCase(),
      };
    })
    .filter((row) => (input.starOnly ? row.code === "star" : true))
    .filter((row) => (input.excludeStar ? row.code !== "star" : true));
  ranked.sort((a, b) => {
    if ((input.sort ?? "ranked") === "fresh") {
      return b.score.freshness - a.score.freshness || (a.doc.slug ?? "").localeCompare(b.doc.slug ?? "");
    }
    return compareRank(a.score, b.score, settings) || (a.doc.slug ?? "").localeCompare(b.doc.slug ?? "");
  });
  if (input.prefer) {
    const onlineIds = input.prefer === "online" ? new Set(await onlineOwnerIds()) : null;
    const preferred = (doc: Row) => (onlineIds ? Boolean(doc.ownerId && onlineIds.has(String(doc.ownerId))) : doc.badges?.includes("verified") === true);
    ranked.sort((a, b) => Number(preferred(b.doc)) - Number(preferred(a.doc)));
  }
  // H16.5: a real ad always sorts above a sample (demo) ad, whatever the sort.
  const seedOwner = await demoOwnerId();
  if (seedOwner) {
    const isSample = (doc: Row) => String(doc.ownerId ?? "") === seedOwner && DEMO_SLUG.test(doc.slug ?? "");
    ranked.sort((a, b) => Number(isSample(a.doc)) - Number(isSample(b.doc)));
  }
  const scope = (input.sort ?? "ranked") === "ranked" ? pinScopeOf(input) : null;
  const pins = scope ? await loadActivePins(scope, now) : [];
  const ordered = applyPins(ranked.map((row) => row.doc), pins, (doc) => String(doc._id), now);
  const promoMap = new Map(ranked.map((row) => [String(row.doc._id), row.promos]));
  const start = (page - 1) * pageSize;
  const pageDocs = await fullRows(ordered.slice(start, start + pageSize));
  const [presented, categoryRows, locationRows] = await Promise.all([presentRows(pageDocs, promoMap, now), loadCategories(), loadLocations()]);
  const present = new Set(pageDocs.map((doc) => String(doc._id)));
  const slotOf = new Map(
    pins.filter((pin) => isPinActive(pin, now) && present.has(pin.listingId)).map((pin) => [pin.listingId, pin.position] as const),
  );
  if (slotOf.size > 0) {
    const slugSlot = new Map(pageDocs.flatMap((doc) => (slotOf.has(String(doc._id)) && doc.slug ? [[doc.slug, slotOf.get(String(doc._id))!] as const] : [])));
    presented.legacy = presented.legacy.map((item) => (item.slug && slugSlot.has(item.slug) ? { ...item, pinPosition: slugSlot.get(item.slug) } : item));
  }
  // H17.1: the words and the numbers of a listing page count the REAL ads only; sample ads are shown but are not counted.
  const sampleOwner = seedOwner;
  const realTotal = sampleOwner ? ordered.filter((doc) => !(String(doc.ownerId ?? "") === sampleOwner && DEMO_SLUG.test(doc.slug ?? ""))).length : ordered.length;
  return {
    hits: presented.hits,
    legacy: presented.legacy,
    total: ordered.length,
    realTotal,
    facets: facetsFrom(ordered, categoryRows, locationRows),
  };
}

export async function countMatching(input: ListingQuery) {
  await connectDb();
  const filter = await buildFilter(input);
  if (!filter) return 0;
  return Listing.countDocuments(filter);
}

export function presentCategory(doc: CategoryDoc) {
  return {
    _id: doc._id,
    slug: doc.slug,
    name: doc.name,
    description: doc.description ?? "",
    order: doc.order ?? 0,
    status: doc.enabled === false ? "disabled" : "active",
    enabled: doc.enabled !== false,
    showOnHome: true,
    homeBlurb: doc.description ?? "",
    homeCities: [...TOP_CITY_SLUGS],
    icon: doc.icon ?? "",
    kind: doc.kind ?? "",
    color: "",
    starEnabled: false,
    moreLabel: "More cities",
    oldSlugs: doc.oldSlugs ?? [],
    deletedAt: doc.deletedAt ?? null,
    minListingsIndex: doc.minListingsIndex ?? 3,
    minListingsLocality: doc.minListingsLocality ?? 10,
    fields: doc.fields ?? [],
  };
}

/** Pick limits by category slug and field key, cached with the category rows. */
async function loadPickLimits() {
  return cached("categories:pick-limits", 30_000, () => pickLimitsByCategory(), ["categories"]);
}

/** The categories for the public site. Each field carries its pick limit (maxPicks), or null when none is set. */
export async function publicCategories() {
  await connectDb();
  const [rows, limits] = await Promise.all([loadCategories(), loadPickLimits()]);
  return rows
    .filter((row) => row.enabled !== false && !row.deletedAt)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name))
    .map((row) => {
      const present = presentCategory(row);
      const fieldLimits = limits.get(row.slug);
      return {
        ...present,
        fields: present.fields.map((field) => ({ ...field, maxPicks: fieldLimits?.get(String(field.key)) ?? null })),
      };
    });
}

export async function categoryBySlug(slug: string) {
  await connectDb();
  const rows = await loadCategories();
  const doc = rows.find((row) => row.enabled !== false && !row.deletedAt && matchSlug(row, slug));
  return doc ? presentCategory(doc) : null;
}
