import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { HeroSearch } from "@/components/HeroSearch";
import { HomeLayout } from "@/components/blocks/HomeLayout";
import { HomeBlocks, SkeletonGrid } from "@/components/HomeBlocks";
import { getCategories, getHomeAds, getHomepageContent, getSite } from "@/lib/queries";
import { JsonLd } from "@/lib/jsonld";
import { canonical } from "@/lib/seo";
import { homeSiteNodes } from "@/lib/seo/home-blog";
import { siteOrganizationNode } from "@/lib/seo-site";
import { chooseHomeSource, getPublishedHome, homeFromLayoutOn, type PublishedHome } from "@/lib/layout/home-read";
import { postAdPath, searchPath } from "@/lib/urls";
import { textOverrides } from "@/app/admin/ui-text/store";
import { pickTexts } from "@/lib/ui/text";
import { UiTextProvider } from "@/components/ui/AdCard";
import { pageMetadata } from "@/lib/ui/meta";
import { getPaths } from "@/server/urls/service";
import { plain } from "@/lib/plain";
import { newDesignOn } from "@/server/site-links/new-design";
import { readShellConfig } from "@/server/site-links/shell-config";
import { NewHome } from "@/components/new/NewHome";
import { CompanyBox } from "@/components/new/CompanyBox";
import { readCompanyDetails } from "@/server/settings/company";
import { HomeBlocksV2 } from "@/components/new/home-blocks/HomeBlocksV2";
import type { BlockBase } from "@/server/models/layout";
import { countryPlaces } from "@/server/locations/site-country";
import { withCategoryIcons } from "@/server/categories/icons";

export const revalidate = 60;

export async function generateMetadata() {
  const content = await getHomepageContent();
  return pageMetadata({
    title: content.seoTitle,
    description: content.seoDescription,
    path: "/",
  });
}

/** The published home layout, or null when there is none (or it cannot be read), so the built-in page below is shown. */
async function publishedHome(): Promise<PublishedHome | null> {
  try {
    return await getPublishedHome();
  } catch (error) {
    console.error("home layout could not be read, showing the built-in page", error);
    return null;
  }
}

/** H7.4: the New design home, as in the Home mockup. Used only while the New design switch is on. */
async function newHome(texts: ReturnType<typeof pickTexts>, layout?: BlockBase[]) {
  const [content, paths, categories, countries, feed, shell, site, company] = await Promise.all([
    getHomepageContent(),
    getPaths(),
    getCategories().then(withCategoryIcons),
    countryPlaces(),
    getHomeAds(),
    readShellConfig(),
    getSite(),
    readCompanyDetails(),
  ]);
  return (
    <UiTextProvider texts={texts}>
      <JsonLd
        data={homeSiteNodes(
          await siteOrganizationNode(site.name || "Tharkoo", {
            logo: canonical("/brand/logo-mark-512.png"),
          }),
          site.name || "Tharkoo",
          searchPath(paths),
        )}
      />
      {layout ? (
        <HomeBlocksV2 blocks={layout} data={{ categories: plain(categories), ads: plain(feed), shell, paths, countries: plain(countries), texts }} />
      ) : (
        <NewHome
          hero={plain(content.hero)}
          categories={plain(categories)}
          ads={plain(feed)}
          shell={shell}
          paths={paths}
          countries={plain(countries)}
          texts={texts}
          categoriesCount={content.homeCategoriesCount}
        />
      )}
      <CompanyBox details={company} compact />
    </UiTextProvider>
  );
}

export default async function Home() {
  const [overrides, newDesign] = await Promise.all([textOverrides(), newDesignOn()]);
  const texts = pickTexts(overrides, "card.", "home.");
  const fromLayout = newDesign ? await homeFromLayoutOn() : false;
  const published = newDesign && !fromLayout ? null : await publishedHome();
  const source = chooseHomeSource({ newDesign, fromLayout, published });
  if (source === "layout" && published) return newHome(texts, published.blocks);
  if (source === "new") return newHome(texts);
  if (source === "layout-v1" && published) {
    return (
      <UiTextProvider texts={texts}>
        <HomeLayout blocks={published.blocks} />
      </UiTextProvider>
    );
  }
  const [content, paths] = await Promise.all([getHomepageContent(), getPaths()]);
  const photo = content.hero.photo;
  const localPhoto = photo.startsWith("/");
  return (
    <UiTextProvider texts={texts}>
      <section className="tk-hero" data-tk="hero">
        {localPhoto ? (
          <Image className="tk-hero-photo" src={photo} alt={content.hero.photoAlt} width={960} height={880} priority sizes="42vw" />
        ) : (
          <img className="tk-hero-photo" src={photo} alt={content.hero.photoAlt} width={960} height={880} />
        )}
        <div className="tk-hero-copy">
          <h1>{content.hero.desktop}</h1>
          <HeroSearch label={content.hero.searchPlaceholder} />
        </div>
      </section>
      <Link href={postAdPath(paths)} data-tk="post-ad" className="tk-btn tk-btn-primary tk-home-post" prefetch={false}>
        {content.hero.postLabel}
      </Link>
      <Suspense fallback={<SkeletonGrid />}>
        <HomeBlocks />
      </Suspense>
    </UiTextProvider>
  );
}
