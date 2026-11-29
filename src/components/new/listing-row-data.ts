import type { ListingDoc } from "@/lib/models";
import { isCityAlias } from "@/lib/seo/district-alias";
import { prettyPlace } from "@/lib/format";
import type { UrlPaths } from "@/lib/urls";
import type { TextFn } from "@/lib/ui/text";
import type { HomeAdCardData } from "./HomeAdCard";
import { homeAdCardData } from "./home-ad-data";

/** The plan badge shown top left of the photo. Empty for a free ad. */
export type RowTier = "" | "new" | "top" | "supertop" | "featured";

/** What the row card shows on top of the Home card data (H14.1). */
export type ListingRowData = HomeAdCardData & {
  tier: RowTier;
  verified: boolean;
  /** The district or area, when it adds to the city. */
  area: string;
};

export type RowLabels = {
  tierNew: string;
  tierTop: string;
  tierSuperTop: string;
  tierFeatured: string;
  photoVerified: string;
  views: string;
  viewOne: string;
  clicks: string;
  clickOne: string;
  saveAd: string;
};

export function rowLabels(t: TextFn): RowLabels {
  return {
    tierNew: t("card.tier.new"),
    tierTop: t("card.tier.top"),
    tierSuperTop: t("card.tier.supertop"),
    tierFeatured: t("ad.pill.featured"),
    photoVerified: t("card.photoVerified"),
    views: t("home.ads.views"),
    viewOne: t("home.ads.viewOne"),
    clicks: t("card.clicks"),
    clickOne: t("card.clickOne"),
    saveAd: t("card.saveAd"),
  };
}

export function tierOf(variant?: string): RowTier {
  switch (variant) {
    case "new":
      return "new";
    case "top":
      return "top";
    case "supertop":
    case "flash":
      return "supertop";
    case "star":
    case "highlight":
      return "featured";
    default:
      return "";
  }
}

export function listingRowData(ad: ListingDoc, categoryNames: Map<string, string>, paths: UrlPaths, fallbackTitle: string): ListingRowData {
  const base = homeAdCardData(ad, categoryNames, paths, fallbackTitle);
  const city = prettyPlace(ad.citySlug);
  const area = ad.place && !isCityAlias(city, ad.place) ? ad.place : "";
  return {
    ...base,
    tier: tierOf(ad.variant),
    verified: Boolean(ad.verified),
    area,
  };
}
