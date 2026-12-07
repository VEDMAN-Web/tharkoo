import { Types } from "mongoose";
import { connectDb } from "@/lib/db";
import { getBlogPosts, getCategories, getCities, getHelpArticles, getStates } from "@/lib/queries";
import { siteUrl } from "@/lib/utils";
import { adPath, blogPath, categoriesPath, categoryPath, citiesPath, cmsPath, contactPath, helpPath, howItWorksPath, joinPath, placePath, prohibitedPath, safetyPath } from "@/lib/urls";
import { Category, Listing, Location, Page } from "@/server/models";
import { getPaths } from "@/server/urls/service";
import { subcategorySitemapEntries } from "@/server/seo/subcategory-sitemap";
import { isCityAlias } from "@/lib/seo/district-alias";
import { addressesFor } from "@/server/listings/ad-code";
import { demoOwnerId, DEMO_SLUG } from "@/server/listings/demo-ads";
import { notSampleClause } from "@/server/seo/real-ads";
import { isTopCity } from "@/lib/seo/top-cities";
import { getIndexing, isCategoryOn, isCityOn } from "@/server/seo/indexing";

/** Listing shards hold only the three indexable page types (category, category+city, category+city+area). */
export const SITEMAP_SHARDS = ["categories", "cities", "districts", "ads", "content"] as const;
export type SitemapShard = (typeof SITEMAP_SHARDS)[number];

/** H18.4: ads are listed newest first, 10,000 per file (ads.xml, ads-2.xml, ...), so any number of ads fits and each file stays quick to build. */
export const AD_PAGE_SIZE = 10_000;
const AD_PAGES_MAX = 500;

/** "ads-2" -> 2. Only ads-2 and up; page 1 is plain "ads". */
export function adShardPage(value: string): number | null {
  const match = /^ads-(\d{1,3})$/.exec(value);
  if (!match) return null;
  const page = Number(match[1]);
  return page >= 2 && page <= AD_PAGES_MAX ? page : null;
}

function liveAdMatch() {
  return {
    status: "active" as const,
    feedHidden: { $ne: true },
    $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: new Date() } }],
  };
}

/** The live, real, indexable ads (what the ads files list). */
async function indexableAdFilter() {
  const seedOwner = await demoOwnerId();
  const notSample = seedOwner ? [{ $nor: [{ ownerId: seedOwner, slug: { $regex: DEMO_SLUG.source } }] }] : [];
  return { $and: [liveAdMatch(), { seoNoindex: false }, ...notSample] };
}

/** How many ads files the index lists (always at least 1). */
export async function adSitemapPages(): Promise<number> {
  await connectDb();
  const count = await Listing.countDocuments(await indexableAdFilter());
  return Math.min(AD_PAGES_MAX, Math.max(1, Math.ceil(count / AD_PAGE_SIZE)));
}

/** The order the old full read came back in (it ran on the type/enabled/order index, ties in insert order): same-slug places keep the same date, and districts the same order. No hint: a missing index must not break the file. */
const PLACE_ORDER = { type: 1, enabled: 1, order: 1, _id: 1 } as const;
type PlaceDateRow = { slug?: string; type: string; updatedAt?: Date };
type DistrictRow = PlaceDateRow & { _id?: unknown; parentId?: unknown; enabled?: boolean };

/** H17.2: lastmod is the record's real date. A page with no real date has none: it is left out, never made up. */
export interface SitemapEntry {
  loc: string;
  lastmod?: string;
}

function origin() {
  return siteUrl().replace(/\/$/, "");
}

function loc(path: string) {
  return `${origin()}${path.startsWith("/") ? path : `/${path}`}`;
}

function stamp(value?: Date | string | null): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** The newest of several real dates, or undefined when there is none. */
function newest(...values: (Date | string | null | undefined)[]): string | undefined {
  const times = values.map((value) => (value ? new Date(value).getTime() : NaN)).filter((time) => !Number.isNaN(time));
  return times.length ? new Date(Math.max(...times)).toISOString() : undefined;
}

export function isShard(value: string): value is SitemapShard {
  return (SITEMAP_SHARDS as readonly string[]).includes(value);
}

export function sitemapXml(entries: SitemapEntry[]) {
  const unique = new Map<string, SitemapEntry>();
  for (const entry of entries) unique.set(entry.loc, entry);
  const body = [...unique.values()]
    .map((entry) => `<url><loc>${entry.loc}</loc>${entry.lastmod ? `<lastmod>${entry.lastmod}</lastmod>` : ""}</url>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>`;
}

export function sitemapIndexXml(shards: SitemapShard[], adPages = 1) {
  const extra = Array.from({ length: Math.max(0, Math.min(AD_PAGES_MAX, adPages) - 1) }, (_, i) => `ads-${i + 2}`);
  const body = shards
    .flatMap((shard) => (shard === "ads" ? [shard, ...extra] : [shard]))
    .map((shard) => `<sitemap><loc>${loc(`/sitemap/${shard}.xml`)}</loc></sitemap>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</sitemapindex>`;
}

export async function shardEntries(shard: SitemapShard, page = 1): Promise<SitemapEntry[]> {
  await connectDb();
  const paths = await getPaths();
  if (shard === "content") {
    const [posts, articles, pages] = await Promise.all([
      getBlogPosts(),
      getHelpArticles(),
      Page.find({ status: "published" }).select("slug updatedAt").lean(),
    ]);
    // The fixed pages have no record that keeps a date, so they carry no lastmod.
    const urls: SitemapEntry[] = ["/", citiesPath(paths), blogPath(paths), helpPath(paths), contactPath(paths), "/terms/", "/privacy/", "/cookies/", "/scam-report/", categoriesPath(), safetyPath(), howItWorksPath(), prohibitedPath()].map((path) => ({ loc: loc(path) }));
    for (const post of posts) if (post.slug) urls.push({ loc: loc(blogPath(paths, post.slug)), lastmod: stamp(post.updatedAt) });
    for (const article of articles) if (article.slug) urls.push({ loc: loc(helpPath(paths, article.slug)), lastmod: stamp(article.updatedAt) });
    for (const page of pages) if (page.slug) urls.push({ loc: loc(cmsPath(paths, page.slug)), lastmod: stamp(page.updatedAt) });
    const seen = new Set<string>();
    return urls.filter((entry) => {
      if (seen.has(entry.loc)) return false;
      seen.add(entry.loc);
      return true;
    });
  }
  const liveMatch = liveAdMatch();
  if (shard === "categories" || shard === "cities" || shard === "districts") {
    // H18.2 (21 Nov 2026): only listing pages with at least one REAL live ad are in the sitemap (sample ads do not count),
    // matching the page's own robots tag. The Indexing rules switches still leave a page out. Category pages stay listed.
    const notSample = await notSampleClause();
    const [categories, cities, states, counted, categoryDocs] = await Promise.all([
      getCategories(),
      getCities(),
      getStates().catch(() => []),
      Listing.aggregate<{ _id: { categoryId: string; cityId: string; stateId: string; districtId: string }; last: Date | null }>([
        { $match: { $and: [liveMatch, ...notSample] } },
        {
          $group: {
            _id: {
              categoryId: { $toString: "$categoryId" },
              cityId: { $toString: "$cityId" },
              stateId: { $toString: "$stateId" },
              districtId: { $toString: "$districtId" },
            },
            last: { $max: { $ifNull: ["$updatedAt", "$publishedAt"] } },
          },
        },
      ]),
      Category.find().select("slug updatedAt").lean<{ slug?: string; updatedAt?: Date }[]>(),
    ]);
    const categoryDate = new Map(categoryDocs.filter((row) => row.slug).map((row) => [row.slug as string, row.updatedAt]));
    const indexing = await getIndexing();
    const cats = categories.filter((cat) => cat.slug && isCategoryOn(indexing, cat.slug));
    const onCities = cities.filter((city) => city.slug && isCityOn(indexing, city.slug));
    const lastBy = new Map<string, Date | null>();
    const realState = new Set<string>();
    const realCity = new Set<string>();
    const realDistrict = new Set<string>();
    for (const row of counted) {
      const key = `${row._id.categoryId}|${row._id.cityId}`;
      const before = lastBy.get(key);
      lastBy.set(key, before && row.last && before > row.last ? before : row.last);
      realState.add(`${row._id.categoryId}|${row._id.stateId}`);
      realCity.add(row._id.cityId);
      realDistrict.add(`${row._id.categoryId}|${row._id.cityId}|${row._id.districtId}`);
    }
    // Only the places these files can list are read (it used to read all ~35 000 places on every request, tens of seconds on prod):
    // the states and cities by slug (their dates are looked up by slug), and the districts that have a real live ad.
    const realStateIds = new Set([...realState].map((key) => key.split("|")[1]));
    const stateSlugs = shard === "cities" ? states.filter((state) => state.slug && realStateIds.has(String((state as { id?: unknown; _id?: unknown }).id ?? (state as { _id?: unknown })._id))).map((state) => state.slug as string) : [];
    const citySlugs = shard === "cities" ? onCities.filter((city) => realCity.has(String(city.id)) || isTopCity(city.slug)).map((city) => city.slug as string) : [];
    const districtIds = shard === "districts" ? [...new Set(counted.map((row) => row._id.districtId))].filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id)) : [];
    const [placeDocs, districtDocs] = await Promise.all([
      stateSlugs.length || citySlugs.length
        ? Location.find({ $or: [{ type: "state", slug: { $in: stateSlugs } }, { type: "city", slug: { $in: citySlugs } }] }).select("slug type updatedAt").sort(PLACE_ORDER).lean<PlaceDateRow[]>()
        : Promise.resolve([] as PlaceDateRow[]),
      districtIds.length
        ? Location.find({ _id: { $in: districtIds }, type: "district" }).select("slug type parentId enabled updatedAt").sort(PLACE_ORDER).lean<DistrictRow[]>()
        : Promise.resolve([] as DistrictRow[]),
    ]);
    const placeDate = new Map(placeDocs.filter((row) => row.slug).map((row) => [`${row.type}:${row.slug}`, row.updatedAt]));
    const urls: SitemapEntry[] = [];
    if (shard === "categories") {
      for (const cat of cats) urls.push({ loc: loc(categoryPath(cat.slug!)), lastmod: stamp(categoryDate.get(cat.slug!)) });
      return urls;
    }
    if (shard === "cities") {
      for (const cat of cats) {
        for (const state of states) if (state.slug && realState.has(`${String(cat._id)}|${String((state as { id?: unknown; _id?: unknown }).id ?? (state as { _id?: unknown })._id)}`)) urls.push({ loc: loc(placePath(cat.slug!, state.slug)), lastmod: newest(placeDate.get(`state:${state.slug}`), categoryDate.get(cat.slug!)) });
        // H23.1: the top 100 cities are listed in every category even before a real ad.
        for (const city of onCities) if (lastBy.has(`${String(cat._id)}|${city.id}`) || isTopCity(city.slug)) urls.push({ loc: loc(placePath(cat.slug!, city.slug!)), lastmod: newest(placeDate.get(`city:${city.slug}`), categoryDate.get(cat.slug!), lastBy.get(`${String(cat._id)}|${city.id}`)) });
      }
      for (const city of onCities) if (realCity.has(String(city.id)) || isTopCity(city.slug)) urls.push({ loc: loc(joinPath(citiesPath(paths), city.slug)), lastmod: stamp(placeDate.get(`city:${city.slug}`)) });
      return urls;
    }
    const cityById = new Map(onCities.map((city) => [city.id, city]));
    for (const row of districtDocs.filter((place) => place.type === "district")) {
      const city = cityById.get(String(row.parentId));
      if (!city?.slug || !row.slug || row.enabled === false || isCityAlias(city.slug, row.slug)) continue;
      for (const cat of cats) {
        if (!realDistrict.has(`${String(cat._id)}|${city.id}|${String((row as { _id?: unknown })._id)}`)) continue;
        urls.push({ loc: loc(placePath(cat.slug!, city.slug, row.slug)), lastmod: newest(row.updatedAt, categoryDate.get(cat.slug!), lastBy.get(`${String(cat._id)}|${city.id}`)) });
      }
    }
    for (const entry of await subcategorySitemapEntries(loc)) urls.push({ loc: entry.loc, lastmod: entry.lastmod });
    return urls;
  }
  // H17.8: the ads shard lists every live REAL ad that is set to be indexed. Sample (demo) ads are never listed; with none, the shard is empty and still valid.
  // H18.4: newest first, AD_PAGE_SIZE per file; page 2 is ads-2.xml and so on.
  const ads = await Listing.find(await indexableAdFilter())
    .select("slug updatedAt publishedAt title categoryId cityId code")
    .sort({ _id: -1 })
    .skip((Math.max(1, page) - 1) * AD_PAGE_SIZE)
    .limit(AD_PAGE_SIZE)
    .lean<{ _id: unknown; slug?: string; updatedAt?: Date; publishedAt?: Date; title?: string; categoryId?: Types.ObjectId; cityId?: Types.ObjectId; code?: string }[]>();
  // H16.2: each ad is listed at its own address (/<category>/<city>/<title>-<code>/); an ad that has no code yet keeps its old link, which forwards.
  const addresses = await addressesFor(ads);
  return ads
    .filter((ad) => ad.slug)
    .map((ad) => ({ loc: loc(addresses.get(String(ad._id)) ?? adPath(paths, ad.slug!)), lastmod: stamp(ad.updatedAt ?? ad.publishedAt) }));
}
