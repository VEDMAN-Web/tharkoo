"use client";

import { Suspense } from "react";
import { useSitePath } from "@/components/useSitePath";
import { JsonLd } from "@/lib/jsonld";
import { webPageNode } from "@/lib/seo/schema";
import { safeHref } from "@/lib/sanitize";
import type { SiteContent } from "@/lib/ui/site-content";
import { LOGO_DARK_DEFAULT, LOGO_LIGHT_DEFAULT, type SiteLogos } from "@/lib/brand";
import { makeT, type UiTextMap } from "@/lib/ui/text";
import type { UrlPaths } from "@/lib/urls";
import type { ShellConfig } from "@/server/site-links/shell-config-rules";
import { AgeGate } from "./AgeGate";
import { CityProvider } from "./CityContext";
import type { CountryOption } from "@/server/locations/country-scope";
import { CookieBanner } from "./CookieBanner";
import { GoogleAnalytics } from "./analytics/GoogleAnalytics";
import { Footer } from "./Footer";
import { FooterNew } from "./FooterNew";
import type { CompanyDetails } from "@/lib/company";
import { Header } from "./Header";
import { HeaderNew } from "./HeaderNew";
import { MainInner } from "./MainInner";
import { MaintenancePopup } from "./MaintenancePopup";
import { ScrollToTop } from "./ScrollToTop";
import { SelectMenu } from "./SelectMenu";
import { UrlPathProvider } from "./UrlPaths";
import { UiTextProvider } from "./help/UiTextProvider";
import { SupportChat } from "./chat/SupportChat";
import { RechargeHost } from "./recharge/RechargeHost";
import { PromoteHost } from "./promote/PromoteHost";
import { SignInPopup } from "./auth/SignInPopup";
import { AccountProvider } from "./account/AccountContext";

type City = { slug: string; name: string; stateSlug?: string };
type Cat = { slug: string; name: string };
type NavLink = { label: string; href: string };

/** The part of the site shell the chrome renders. SiteShell (server) prepares it so the page only carries these fields. */
export type ChromeData = {
  site: {
    name?: string;
    tagline?: string;
    legalName?: string;
    countryName?: string;
    supportHours?: string;
    logoText?: string;
    logos?: SiteLogos;
    /** H17.11: the Google Analytics measurement ID set in Settings; empty means no tag and the plain cookie notice. */
    analyticsId?: string;
    /** H17.13: show the small RTA link in the footer (the Settings switch; on by default). */
    rtaLabel?: boolean;
    /** H28.1: the maintenance pop-up covers the page (Admin > Settings > Emergency switches). */
    maintenance?: boolean;
    /** H25.4: the company line in the footer (Admin > Settings > Company details). */
    company?: CompanyDetails;
  };
  content: Pick<SiteContent, "hero" | "header" | "socials" | "support" | "footer" | "age" | "cookies">;
  footerLinks: NavLink[];
  socialLinks: NavLink[];
  categories: Cat[];
  cities: City[];
  /** H7.4c: the enabled countries, for the header country list. */
  countries: CountryOption[];
  cityCount: number;
  user: { email: string; roles: string[] } | null;
  /** H7.1: the New design switch. Off shows the old header, footer and no chat. */
  newDesign: boolean;
  shell: ShellConfig;
  /** H7.8: the UI-text overrides for the header and the live chat. */
  texts?: UiTextMap;
  signIn: { showMobile: boolean; image: string; imageFocus?: string };
};

export function PathChrome({ shell, paths, children }: { shell: ChromeData; paths: UrlPaths; children: React.ReactNode }) {
  const path = useSitePath();
  if (path.startsWith("/admin") || path.startsWith("/styleguide/admin")) {
    return (
      <UrlPathProvider paths={paths}>
        <div className="min-h-screen bg-bg text-text">
          <main id="main">{children}</main>
          <SelectMenu />
        </div>
      </UrlPathProvider>
    );
  }
  const { site, categories, cities, countries, cityCount, user, content, footerLinks, socialLinks, newDesign, shell: config, texts, signIn } = shell;
  // Style guides are tool pages: no age gate and no cookie banner.
  const toolPage = path.startsWith("/styleguide");
  const siteName = site.logoText || site.name || "Tharkoo";
  const logos = site.logos ?? { light: LOGO_LIGHT_DEFAULT, dark: LOGO_DARK_DEFAULT };
  const analyticsText = makeT(texts);
  return (
    <UrlPathProvider paths={paths}>
    <UiTextProvider texts={texts}>
    <CityProvider cities={cities}>
    <AccountProvider>
      <ScrollToTop />
      <SelectMenu />
      {path === "/" ? <JsonLd data={webPageNode({ name: site.name || "Tharkoo", path, siteName: site.name || "Tharkoo" })} /> : null}
      {newDesign ? (
        <div className="tkn" data-design="new" inert={site.maintenance && !toolPage ? true : undefined}>
          <HeaderNew siteName={siteName} logo={logos.light} shell={config} cities={cities} countries={countries} categories={categories} texts={texts} />
          <MainInner>{children}</MainInner>
          <FooterNew siteName={siteName} logo={logos.light} shell={config} categories={categories} rta={site.rtaLabel !== false} company={site.company} />
          <SupportChat chat={config.chat} texts={texts} hours={content.support.hours || site.supportHours || ""} />
          <Suspense fallback={null}>
            <RechargeHost />
          </Suspense>
          <PromoteHost />
          <SignInPopup showMobile={signIn.showMobile} image={signIn.image} imageFocus={signIn.imageFocus} />
        </div>
      ) : (
        <>
          <Header
            siteName={siteName}
            countryName={site.countryName || "India"}
            searchPlaceholder={content.hero.searchPlaceholder}
            postCta={content.header.postLabel}
            categories={categories}
            cities={cities}
            user={user}
            social={content.socials.length ? content.socials : socialLinks}
            chrome={content.header}
          />
          <MainInner>{children}</MainInner>
          <div
            id="tk-facts"
            hidden
            data-hours={content.support.hours || site.supportHours || ""}
            data-wa={content.support.whatsapp || ""}
            data-tg={content.support.telegram || ""}
          />
          <Footer
            siteName={site.name || "Tharkoo"}
            legalName={site.legalName || "Tharkoo"}
            cityCount={cityCount}
            about={site.tagline || ""}
            categories={categories}
            links={footerLinks}
            social={content.socials.length ? content.socials : socialLinks}
            content={content.footer}
            rtaText={site.rtaLabel !== false ? analyticsText("chrome.footer.rta") : ""}
          />
        </>
      )}
      {site.maintenance && !toolPage ? <MaintenancePopup title={analyticsText("chrome.maintenance.title")} body={analyticsText("chrome.maintenance.body")} logo={logos.light} siteName={siteName} /> : null}
      {toolPage || site.maintenance ? null : (
      <AgeGate
        brand="Tharkoo"
        title={content.age.title}
        lead={content.age.lead}
        rest={content.age.rest}
        terms={content.age.terms}
        yes={content.age.yes === "ACCEPT" || content.age.yes === "Accept" ? "I am 18 or older, enter" : content.age.yes}
        no={content.age.no}
        noHref={safeHref(content.age.noHref) || "https://www.google.com"}
      />
      )}
      {toolPage || site.maintenance ? null : (
      <CookieBanner
        body={site.analyticsId ? analyticsText("cookie.analytics.body") : content.cookies.body}
        accept={site.analyticsId ? analyticsText("cookie.analytics.accept") : content.cookies.accept}
        necessary={site.analyticsId ? analyticsText("cookie.analytics.necessary") : content.cookies.necessary}
        notice={site.analyticsId ? analyticsText("cookie.analytics.notice") : content.cookies.notice}
        noticeHref={safeHref(content.cookies.noticeHref) || "/cookies/"}
      />
      )}
      {toolPage || !site.analyticsId ? null : <GoogleAnalytics measurementId={site.analyticsId} />}
    </AccountProvider>
    </CityProvider>
    </UiTextProvider>
    </UrlPathProvider>
  );
}
