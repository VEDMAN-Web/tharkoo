import { sampleNoteText } from "@/lib/seo/sample-note";
import { notFound, permanentRedirect } from "next/navigation";
import type { Metadata } from "next";
import { resolveListingLayout } from "@/components/blocks/ListingLayout";
import { ListingPageView } from "@/components/ListingPage";
import { makeT } from "@/lib/ui/text";
import { textOverrides } from "@/app/admin/ui-text/store";
import {
  getCategories,
  getCategory,
  getCitiesFor,
  getStatesFor,
  getDistricts,
  getFeed,
  getHomepageContent,
  getLocationBySlug,
  getSeoFor,
  getSiblingCities,
  getSite,
  getStarListings,
  listingCountsByCategoryCity,
  pageOutOfRange,
} from "@/lib/queries";
import { prettyPlace } from "@/lib/format";
import { nearbyCities, popularSearches } from "@/lib/seo/local-links";
import { getIndexing, hubMinimum, isHubOn } from "@/server/seo/indexing";
import { canonical, fillTemplate } from "@/lib/seo";
import { placePath, postAdPath, searchPath } from "@/lib/urls";
import { activeFilterKeys, listingCanonicalSuffix } from "@/server/search/filter-seo";
import { withUrlSeo, urlHeading } from "@/lib/seo/override";
import { hubCopy } from "@/lib/seo-site";
import { resolveListingCopy } from "@/server/content/listing-copy";
import { withSeoDefaults } from "@/lib/ui/meta-defaults";
import { getPaths } from "@/server/urls/service";
import { fallbackLanding, mergeLanding, visibleHeading, type LandingCopy } from "@/lib/seo/landing";
import { cityGuide, guideSlugs, type CityGuideInput } from "@/lib/seo/city-guide";
import { findGuide } from "@/lib/queries";
import { chosenCountrySlug } from "@/server/locations/chosen-country";
import { blogPath } from "@/lib/urls";
import { isTopCity } from "@/lib/seo/top-cities";
import { isCityAlias } from "@/lib/seo/district-alias";
import { SubcategoryChips } from "../SubcategoryChips";
import { loadCardWidth } from "@/server/listings/card-width";
import { readShellConfig } from "@/server/site-links/shell-config";
import { bandChoice, hasOwnBand, heroBandFrom } from "@/components/new/band-image";
import { FallbackAds } from "@/components/FallbackAds";
import { loadFallbackSections, showFallback } from "@/lib/fallback-ads";
import { ListingFrame } from "@/components/new/ListingFrame";
import { introCategory, listingFrameProps } from "@/components/new/listing-frame-props";
import { attributePicks, hasFieldPicks, listingFilterQuery, type ListingToggles } from "@/components/new/listing-filters";
import { pagedText, withPagination } from "@/lib/seo/pagination";
import { listingLabels, placeSelects } from "@/components/new/listing-frame-props";
import { listingHeading } from "@/lib/layout/listing";
import { type ListingParams } from "@/server/search/filter-seo";

type Props = {
  params: Promise<{ category: string; location: string }>;
  searchParams: Promise<ListingParams & { page?: string; photos?: string; verified?: string }>;
};

export const revalidate = 300;

function landingFor(
  site: { name?: string; landings?: Record<string, Partial<LandingCopy>> },
  input: { category: string; city: string; count: number; indexable?: boolean; districts?: string[]; updated?: string; sampleNote?: string; guide?: CityGuideInput | null },
) {
  // H23.1: a top city has its own written guide; other places keep the short fallback copy.
  const fallback = input.guide ? cityGuide({ ...input.guide, count: input.count, site: site.name }) : fallbackLanding({ ...input, site: site.name });
  return mergeLanding(fallback, site.landings?.[`${input.category.toLowerCase()}|${input.city.toLowerCase()}`]);
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { category, location } = await params;
  const sp = await searchParams;
  const [cat, loc, seo, site] = await Promise.all([
    getCategory(category),
    getLocationBySlug(location),
    getSeoFor("location", category),
    getSite(),
  ]);
  if (!cat || !loc) return {};
  const hubMin = hubMinimum(await getIndexing(), cat, loc.slug || location);
  const top = isTopCity(loc.slug || location);
  const feed = await getFeed(
    loc.kind === "state"
      ? { categorySlug: category, stateSlug: location }
      : { categorySlug: category, citySlug: location },
    1,
  );
  const vars = {
    category: cat.name,
    city: loc.name,
    state: loc.kind === "state" ? loc.name : loc.stateSlug,
    count: feed.realTotal,
    site: site.name,
    year: new Date().getFullYear(),
    districtPref: "",
  };
  const copy = landingFor(site as { name?: string; landings?: Record<string, Partial<LandingCopy>> }, {
    category: cat.name || category,
    city: loc.name || location,
    count: feed.realTotal,
    indexable: !!isHubOn(hubMin) && (feed.realTotal > 0 || top),
    sampleNote: await sampleNoteText(),
    guide: top ? { categorySlug: cat.slug || category, category: cat.name || category, city: loc.name || location, citySlug: loc.slug || location, state: prettyPlace(loc.stateSlug) || undefined, article: await guideLink(cat.slug || category, loc.slug || location) } : null,
  });
  const resolved =
    (site as { listingCopySource?: string }).listingCopySource === "content"
      ? await resolveListingCopy({
          kind: "place",
          path: placePath(cat.slug || category, loc.slug || location),
          categorySlug: cat.slug || category,
          category: cat.name || category,
          place: loc.name || location,
          state: String(vars.state ?? ""),
          count: feed.realTotal,
          indexable: !!isHubOn(hubMin) && (feed.realTotal > 0 || top),
          mode: "content",
        })
      : null;
  const baseTitle = resolved?.title ?? fillTemplate(seo?.title || copy.title, vars);
  const description = resolved?.description ?? fillTemplate(seo?.description || copy.description, vars);
  const pageNo = Math.max(1, Number(sp.page) || 1);
  // H17.3: page 2 and later say so in the title (and in the heading below).
  const title = pagedText(baseTitle, pageNo);
  const filtered = activeFilterKeys(sp).length > 0;
  // H18.2: indexed only with at least one REAL ad (sample ads do not count); H23.1: the top 100 cities are indexed anyway.
  const thin = !isHubOn(hubMin) || (feed.realTotal < 1 && !top);
  const clean = placePath(cat.slug || category, loc.slug || location);
  const suffix = listingCanonicalSuffix(sp, pageNo);
  // Filter URLs are noindex, follow, and their canonical is the clean page (see filter-seo.ts).
  const meta = await withSeoDefaults(
    await withUrlSeo(clean, {
      title,
      description,
      path: `${clean}${suffix}`,
      canonicalUrl: canonical(`${clean}${suffix}`),
      index: !thin && pageNo === 1 && !filtered,
      follow: true,
    }),
  );
  return filtered ? meta : withPagination(meta, clean, pageNo, feed.pages);
}

export default async function LocationPage({ params, searchParams }: Props) {
  const { category, location } = await params;
  const sp = await searchParams;
  if (pageOutOfRange(sp.page, 1) && !/^[1-9]\d*$/.test(sp.page || "")) notFound();
  const page = Math.max(1, Number(sp.page) || 1);
  const [cat, loc] = await Promise.all([getCategory(category), getLocationBySlug(location)]);
  if (!cat || !loc || (loc.kind !== "city" && loc.kind !== "state")) notFound();
  const hubMin = hubMinimum(await getIndexing(), cat, loc.slug || location);
  const top = isTopCity(loc.slug || location);
  if ((cat.slug && cat.slug !== category) || (loc.slug && loc.slug !== location)) {
    permanentRedirect(placePath(cat.slug || category, loc.slug || location));
  }

  const filter =
    loc.kind === "state"
      ? { categorySlug: category, stateSlug: location }
      : { categorySlug: category, citySlug: location };
  if (sp.photos) Object.assign(filter, { photos: { $exists: true, $ne: [] } });
  if (sp.verified) Object.assign(filter, { verified: true });
  if (sp.video === "1") Object.assign(filter, { video: true });
  if (sp.online === "1") Object.assign(filter, { online: true });
  // H7.4b: the field picks from the filter panel (choices, number ranges, yes/no), applied by the listing query.
  const picks = attributePicks(sp, cat.fields);
  const attributes = hasFieldPicks(picks) ? { attributes: picks } : {};
  Object.assign(filter, attributes);

  const canonicalPath = placePath(cat.slug || category, loc.slug || location);
  const country = await chosenCountrySlug();
  const [seo, site, stars, feed, siblings, districts, paths, heading, counts, categories, cardWidth, states, cities, hero] = await Promise.all([
    getSeoFor("location", category),
    getSite(),
    getStarListings(loc.kind === "city" ? { categorySlug: category, citySlug: location, ...attributes } : filter),
    getFeed(filter, page),
    loc.kind === "city" && loc.stateSlug ? getSiblingCities(loc.stateSlug) : Promise.resolve([]),
    loc.kind === "city" ? getDistricts(loc.slug || location).then((rows) => rows.filter((row) => !isCityAlias(loc.name, row.name || ""))) : Promise.resolve([]),
    getPaths(),
    urlHeading(canonicalPath, ""),
    listingCountsByCategoryCity().catch(() => []),
    getCategories().catch(() => []),
    loadCardWidth(),
    getStatesFor(country, [loc.kind === "state" ? loc.slug : loc.stateSlug, loc.slug]).catch(() => []),
    getCitiesFor(country, [loc.slug]).catch(() => []),
    getHomepageContent().then(heroBandFrom),
  ]);
  if (sp.page && Number(sp.page) > feed.pages) notFound();

  const stateName = prettyPlace(loc.stateSlug) || loc.name;
  const vars = {
    category: cat.name,
    city: loc.name,
    state: stateName,
    count: feed.realTotal,
    site: site.name,
    year: new Date().getFullYear(),
    districtPref: "",
  };
  const names = new Map(categories.map((row) => [row.slug, row.name || row.slug || ""]));
  // H17.4: Nearby are cities of the same state; Popular searches are category + city pages that have ads (never a made-up phrase).
  const nearby = nearbyCities({ slug: loc.slug, stateSlug: loc.stateSlug }, cities, counts, cat.slug || category);
  const cityNames = new Map(cities.map((row) => [row.slug || "", row.name || ""]));
  const popularLinks = popularSearches(counts, names, cityNames, { excludePage: { categorySlug: cat.slug || category, citySlug: loc.slug || location } });
  const copy = landingFor(site as { name?: string; landings?: Record<string, Partial<LandingCopy>> }, {
    category: cat.name || category,
    city: loc.name || location,
    count: feed.realTotal,
    indexable: !!isHubOn(hubMin) && (feed.realTotal > 0 || top),
    sampleNote: await sampleNoteText(),
    guide: top ? { categorySlug: cat.slug || category, category: cat.name || category, city: loc.name || location, citySlug: loc.slug || location, state: stateName, districts: districts.map((row) => row.name || "").filter(Boolean).slice(0, 4), article: await guideLink(cat.slug || category, loc.slug || location) } : null,
    districts: districts.map((row) => row.name || "").filter(Boolean).slice(0, 3),
    updated: feed.items[0]?.publishedAt ? new Date(feed.items[0].publishedAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }) : undefined,
  });
  const texts = await textOverrides();
  // H8.32: with the switch "content" the words come from the listing copy resolver (the content editor first); otherwise from today's sources.
  const resolved =
    (site as { listingCopySource?: string }).listingCopySource === "content"
      ? await resolveListingCopy({
          kind: "place",
          path: canonicalPath,
          categorySlug: cat.slug || category,
          category: cat.name || category,
          place: loc.name || location,
          state: stateName,
          count: feed.realTotal,
          indexable: !!isHubOn(hubMin) && (feed.realTotal > 0 || top),
          districts: districts.map((row) => row.name || "").filter(Boolean).slice(0, 3),
          updated: feed.items[0]?.publishedAt ? new Date(feed.items[0].publishedAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }) : undefined,
          mode: "content",
        })
      : null;
  const hub = resolved ? { intro: resolved.intro, faqs: resolved.faqs } : await hubCopy(canonicalPath, { intro: copy.intro || fillTemplate(seo?.intro || "", vars), faqs: copy.faqs });
  const t = makeT(texts);
  const filtered = Boolean(sp.photos || sp.verified);
  const siblingLinks = nearby.map((city) => ({
    href: placePath(cat.slug || category, city.slug || ""),
    label: t("listing.link.in", { name: cat.name, place: city.name || prettyPlace(city.slug) }),
  }));

  const layout = await resolveListingLayout({ path: canonicalPath, category: cat.slug || category, vars });
  // H7.4: the New design title band (image, search bar and chips) replaces the chips that sit under the list.
  // H7.32: the New design band on every location page, always.
  const shell = await readShellConfig();
  const citySlug = loc.slug || location;
  const categorySlug = cat.slug || category;

  const crumbs = [
    { name: t("listing.crumb.home"), path: "/" },
    { name: cat.name!, path: `/${cat.slug}/` },
    ...(loc.stateSlug && loc.stateSlug !== (loc.slug || location) ? [{ name: `${stateName} ${cat.name}`, path: placePath(cat.slug || category, loc.stateSlug) }] : []),
    { name: `${loc.name} ${cat.name}`, path: canonicalPath },
  ];
  const h1 = pagedText(resolved ? resolved.h1 : heading || visibleHeading(fillTemplate(seo?.h1 || "", vars), copy.h1), page);
  const toggles: ListingToggles = { verified: sp.verified === "1", photos: sp.photos === "1", video: sp.video === "1", online: sp.online === "1" };
  const filterQs = listingFilterQuery(picks, toggles);
  // H7.32 (FIX B): few own ads keep their place, and fallback ads go below them. Nothing is empty.
  const own = showFallback(feed);
  const fallback = own
    ? await loadFallbackSections({
        scope: {
          categorySlug: cat.slug || category,
          categoryName: cat.name || undefined,
          stateSlug: loc.kind === "city" ? loc.stateSlug || undefined : loc.slug || location,
          placeName: loc.name,
        },
        ownSlugs: feed.items.map((ad) => ad.slug || "").filter(Boolean),
        t,
      })
    : [];
  const emptyLead =
    feed.total === 0
      ? { text: t("listing.empty.leadPlace", { place: loc.name || "" }), button: t("listing.empty.buttonPlace", { place: loc.name || "" }), href: postAdPath(paths) }
      : undefined;
  const listing = (
    <ListingPageView
      layout={layout}
      texts={texts}
      pageName={h1}
      h2={fillTemplate(seo?.h2 || "", vars)}
      intro={hub.intro}
      faqs={hub.faqs}
      popular={popularLinks.map((link) => ({ href: placePath(link.categorySlug, link.citySlug), label: t("listing.link.in", { name: link.categoryName, place: link.cityName }) }))}
      footer={fillTemplate(seo?.footer || "", vars)}
      crumbs={crumbs}
      districts={districts.map((d) => ({ href: placePath(cat.slug || category, loc.slug || location, d.slug || ""), label: d.name! }))}
      path={`${canonicalPath}${filterQs ? `?${filterQs}` : ""}`}
      stars={stars}
      items={feed.items}
      page={feed.page}
      pages={feed.pages}
      total={feed.total}
      noindex={!isHubOn(hubMin) || (feed.realTotal < 1 && !top) || page > 1 || (filtered && feed.total === 0)}
      siblingLinks={siblingLinks}
      emptyNearby={siblings.slice(0, 6).map((c) => ({ href: placePath(cat.slug || category, c.slug || ""), label: c.name! }))}
      hideEmpty={feed.total === 0}
      fallback={own ? <FallbackAds sections={fallback} layout="row" lead={emptyLead} /> : undefined}
    />
  );
  // H7.4b: New design. The title band and the filter panel frame the list; the ads and the blocks below go in the list column.
  const introTemplate = String(layout.blocks.find((block) => block.type === "listingHeader")?.props.introTemplate ?? "");
  const labels = listingLabels(t);
  const places = placeSelects({
    categorySlug,
    categories,
    states,
    cities,
    districts,
    stateSlug: loc.kind === "city" ? loc.stateSlug || undefined : loc.kind === "state" ? loc.slug || location : undefined,
    citySlug: loc.kind === "city" ? citySlug : undefined,
    labels,
  });
  const homeContent = await getHomepageContent();
  const frame = listingFrameProps({
    crumbs,
    h1,
    intro: listingHeading(introTemplate, "", { ...layout.vars, h1 }) || t("listing.band.introPlace", { category: introCategory(cat.name), place: loc.name }),
    photo: bandChoice(shell, hero, { city: loc.kind === "city" ? citySlug : undefined, category: categorySlug }),
    categorySlug,
    citySlug: loc.kind === "city" ? citySlug : undefined,
    searchAction: searchPath(paths),
    searchPlaceholder: t("listing.band.searchPlaceholder", { category: cat.name, place: loc.name }),
    chips: loc.kind === "city" ? <SubcategoryChips variant="band" category={categorySlug} city={citySlug} /> : null,
    fields: cat.fields,
    picks,
    toggles,
    panelPath: canonicalPath,
    total: feed.total,
    labels,
    places,
    showBand: homeContent.showListingBand || hasOwnBand(shell, { city: loc.kind === "city" ? citySlug : undefined, category: categorySlug }),
    template: {
      state: {
        category: { slug: categorySlug, name: cat.name || categorySlug },
        ...(loc.kind === "city" ? { city: { slug: citySlug, name: loc.name || citySlug } } : { state: { slug: loc.slug || location, name: loc.name || location } }),
        toggles,
        picks,
        fields: cat.fields,
      },
      crumbs,
      h1,
      total: feed.total,
      nearby: own,
      placeName: loc.name || undefined,
      pagePath: canonicalPath,
      t,
    },
  });
  return (
    <div data-card-width={cardWidth}>
      <ListingFrame
        header={frame.header}
        bandStyle={frame.bandStyle}
        labels={labels}
        head={frame.head}
        chips={frame.chips}
        searchForm={frame.searchForm}
        filters={frame.filters}
        activeCount={frame.activeCount}
      >
        {listing}
      </ListingFrame>
    </div>
  );
}

/** H24.3: the matching article for a top city page, or none. */
async function guideLink(categorySlug: string, citySlug: string) {
  try {
    const found = await findGuide(guideSlugs(categorySlug, citySlug));
    if (!found) return null;
    return { href: blogPath(await getPaths(), found.slug), title: found.title };
  } catch {
    return null;
  }
}
