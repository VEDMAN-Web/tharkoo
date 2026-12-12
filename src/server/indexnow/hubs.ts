import { connectDb } from "@/lib/db";
import { publicPathsOf } from "@/server/listings/ad-code";
import { listingPagePaths } from "@/server/listings/revalidate";
import { Category, Listing } from "@/server/models";
import { explainUrl } from "@/server/seo/explain";
import { postIndexNow, queueIndexNow } from "@/server/indexnow/ping";

/**
 * H25.8: new pages announce themselves to the search engines (IndexNow: Bing, Yandex and others; Google reads the sitemap).
 * When an ad goes live, its own address and the category, city and area pages it fills are sent, so a city or category page is
 * known the day its first ad appears. Only pages that are indexable by the site's own rules are sent: a category or city switched
 * off in Admin > SEO > Indexing rules is never announced.
 */

type HubSource = { slug?: string | null; title?: string | null; code?: string | null; cityId?: unknown; districtId?: unknown };

/** The category, city and area pages an ad fills, keeping only the indexable ones (no home page, no ad addresses). */
export async function indexableHubPaths(listing: HubSource, categorySlug?: string | null): Promise<string[]> {
  if (!categorySlug) return [];
  await connectDb();
  if (!(await Category.exists({ slug: categorySlug, enabled: { $ne: false } }))) return [];
  const all = await listingPagePaths(listing, categorySlug);
  const hubs = all.filter((path) => path !== "/" && !path.startsWith("/ad/") && !(listing.code && path.endsWith(`-${listing.code}/`)));
  return keepIndexable(hubs);
}

async function keepIndexable(paths: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const path of paths) {
    try {
      const result = await explainUrl(path);
      if ("indexable" in result && result.indexable) out.push(path);
    } catch (error) {
      console.error("indexnow.hub_check_failed", path, error instanceof Error ? error.message : error);
    }
  }
  return out;
}

type LiveAd = HubSource & { _id: unknown; status?: string | null; categoryId?: unknown };

/**
 * Queues an ad's own address (its public address, or /ad/<slug>/ when it has no id) so the search engines see it went live,
 * changed or ended; for a live ad also the indexable pages it fills. Never throws.
 */
export async function announceLiveAd(listing: Partial<LiveAd>, categorySlug?: string | null): Promise<void> {
  if (!listing.slug) return;
  try {
    await connectDb();
    const own = listing._id ? await publicPathsOf([listing as never]) : [`/ad/${listing.slug}/`];
    const hubs = listing.status === "active" ? await indexableHubPaths(listing, categorySlug) : [];
    queueIndexNow([...own, ...hubs]);
  } catch (error) {
    console.error("indexnow.announce_failed", error instanceof Error ? error.message : error);
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const CATCH_UP_LIMIT = 2000;

/**
 * The daily catch-up: every ad that went live or changed in the last day (and is indexable), the pages it fills, and every
 * category added in the last day. Sends them in one batch, so a page missed by the instant ping is still announced.
 */
export async function announceRecentPages(now: number = Date.now(), windowMs: number = DAY_MS + 2 * 60 * 60 * 1000): Promise<{ urls: number; sent: boolean }> {
  await connectDb();
  const since = new Date(now - windowMs);
  const ads = await Listing.find({
    status: "active",
    seoNoindex: false,
    expiresAt: { $gt: new Date(now) },
    $or: [{ publishedAt: { $gte: since } }, { updatedAt: { $gte: since } }],
  })
    .select("_id slug title code categoryId cityId districtId")
    .sort({ updatedAt: -1 })
    .limit(CATCH_UP_LIMIT)
    .lean<LiveAd[]>();
  const categories = await Category.find({ _id: { $in: [...new Set(ads.map((ad) => String(ad.categoryId)))] } })
    .select("slug")
    .lean<{ _id: unknown; slug?: string }[]>();
  const slugOf = new Map(categories.map((row) => [String(row._id), row.slug]));
  const newCategories = await Category.find({ enabled: { $ne: false }, createdAt: { $gte: since } }).select("slug").lean<{ slug?: string }[]>();

  const hubCandidates = new Set<string>(newCategories.filter((row) => row.slug).map((row) => `/${row.slug}/`));
  for (const ad of ads) {
    const categorySlug = slugOf.get(String(ad.categoryId));
    if (!categorySlug) continue;
    for (const path of await listingPagePaths(ad, categorySlug)) {
      if (path !== "/" && !path.startsWith("/ad/") && !(ad.code && path.endsWith(`-${ad.code}/`))) hubCandidates.add(path);
    }
  }
  const urls = [...(await publicPathsOf(ads as never[])), ...(await keepIndexable([...hubCandidates]))];
  if (urls.length === 0) return { urls: 0, sent: false };
  const { canonical } = await import("@/lib/seo");
  const result = await postIndexNow([...new Set(urls)].map((path) => (path.startsWith("http") ? path : canonical(path))));
  return { urls: result.count, sent: result.sent };
}
