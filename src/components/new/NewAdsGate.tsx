"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { MapPin } from "lucide-react";
import { useSiteCountrySlug } from "@/components/SiteCountry";
import { isoCountryBySlug } from "@/lib/countries";
import { DEFAULT_COUNTRY_SLUG } from "@/server/locations/country-scope";
import type { HomeAdLabels } from "./HomeAdCard";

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
 * H25.7: every other visitor sees the ads the page was built with: the admin's fixed home ads. A visitor who chose
 * another enabled country no longer gets that country's newest ads here, so new ads never reach the home page.
 */
export function NewAdsGate({ enabledSlugs, postHref, children }: { enabledSlugs: string[]; postHref: string; section: CountryAdsSection; children: ReactNode }) {
  const slug = useSiteCountrySlug();
  const chosen = isoCountryBySlug(slug);
  const own = slug === DEFAULT_COUNTRY_SLUG || !chosen;
  if (own || enabledSlugs.includes(slug)) return <>{children}</>;
  const place = chosen?.name ?? slug;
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
