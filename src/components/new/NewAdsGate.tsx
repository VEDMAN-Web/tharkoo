"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { MapPin } from "lucide-react";
import { useSiteCountrySlug } from "@/components/SiteCountry";
import { isoCountryBySlug } from "@/lib/countries";
import { api } from "@/lib/ui/api";
import { DEFAULT_COUNTRY_SLUG } from "@/server/locations/country-scope";
import { HomeAdCard, type HomeAdCardData, type HomeAdLabels } from "./HomeAdCard";
import { HomeAdsSection } from "./HomeAdsSection";

/** What the block needs to draw the chosen country's own ads (the page holds India's, which it draws itself). */
export type CountryAdsSection = {
  eyebrow: string;
  /** Has `{city}` where the place goes; a country's block puts the country name there. */
  titleTemplate: string;
  listLabel: string;
  moreHref: string;
  moreText: string;
  fallbackTitle: string;
  labels: HomeAdLabels;
  firstRowCards: number;
};

/**
 * H7.10 / P1: the "Latest ads" block. A visitor who chose a country the admin has not enabled sees an empty state here
 * instead of the ads: a pastel icon, "No ads in {Country} yet", a line inviting the first post and one "Post your ad"
 * button. The choice is in the browser cookie, so it is read after the page loads (the page stays cacheable).
 *
 * A visitor who chose another enabled country gets that country's newest ads, asked for after the page loads; with
 * none, the same empty state. India (and no choice) keeps the ads the page was built with.
 */
export function NewAdsGate({ enabledSlugs, postHref, section, children }: { enabledSlugs: string[]; postHref: string; section: CountryAdsSection; children: ReactNode }) {
  const slug = useSiteCountrySlug();
  const chosen = isoCountryBySlug(slug);
  const own = slug === DEFAULT_COUNTRY_SLUG || !chosen;
  const enabled = enabledSlugs.includes(slug);
  const [loaded, setLoaded] = useState<{ slug: string; ads: HomeAdCardData[] } | null>(null);
  useEffect(() => {
    if (own || !enabled) return;
    let current = true;
    api<{ ads: HomeAdCardData[] }>(`/api/home-ads?country=${encodeURIComponent(slug)}`).then((res) => {
      if (current) setLoaded({ slug, ads: res.ok ? res.data.ads || [] : [] });
    });
    return () => {
      current = false;
    };
  }, [own, enabled, slug]);

  if (own) return <>{children}</>;
  const place = chosen?.name ?? slug;
  if (enabled && loaded?.slug !== slug) return null;
  const ads = enabled && loaded ? loaded.ads : [];
  if (ads.length) {
    return (
      <HomeAdsSection id="home-fresh" eyebrow={section.eyebrow} title={section.titleTemplate.split("{city}").join(place)} listLabel={section.listLabel} moreHref={section.moreHref} moreText={section.moreText}>
        {ads.map((ad, position) => (
          <li key={ad.slug}>
            <HomeAdCard ad={{ ...ad, title: ad.title || section.fallbackTitle }} labels={section.labels} order={position} eager={position < section.firstRowCards} />
          </li>
        ))}
      </HomeAdsSection>
    );
  }
  return (
    <section className="tkh-page tkh-section tkh-empty" aria-labelledby="home-empty">
      <div className="tkh-empty-card">
        <span className="tkh-empty-icon" aria-hidden="true">
          <MapPin size={28} strokeWidth={2} />
        </span>
        <h2 id="home-empty" className="tkh-empty-title">No ads in {place} yet</h2>
        <p className="tkh-empty-text">Be the first to post here.</p>
        <Link className="tkn-btn tkn-btn-primary" href={postHref} prefetch={false}>
          Post your ad
        </Link>
      </div>
    </section>
  );
}
