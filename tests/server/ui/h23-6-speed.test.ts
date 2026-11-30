import { createElement, type RefObject } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import { SlideTrack } from "@/components/new/CardSlides";
import type { CardSlide } from "@/components/new/card-slides";
import { cardSrcSet } from "@/lib/media";
import { placeSelects, listingLabels } from "@/components/new/listing-frame-props";
import { blogPostingNode } from "@/lib/seo/schema";

const ref = { current: null } as RefObject<never>;
const noop = () => undefined;
const CDN = "https://res.cloudinary.com/x/image/upload/c_limit,w_640,f_auto,q_auto/tharkoo/listings/";
const photos: CardSlide[] = ["a", "b", "c", "d"].map((id) => ({ kind: "image", src: CDN + id }));

function track(reach: number | undefined, eager = true) {
  return renderToStaticMarkup(
    createElement(SlideTrack, { slides: photos, href: "/meetups/surat/x-k7q2z/", trackRef: ref, videoRef: ref, onScroll: noop, onTouch: noop, title: "Coffee", place: "Surat", eager, reach }),
  );
}

describe("H23.6 card photos load only what is shown next", () => {
  it("renders the first two photos and keeps empty slides for the rest", () => {
    const html = track(0);
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html.match(/class="tkh-ad-slide"/g)).toHaveLength(2);
  });

  it("loads one more photo each time a slide is reached", () => {
    expect(track(2).match(/<img /g)).toHaveLength(4);
  });

  it("gives the first photo of a first-row card high priority, and no other", () => {
    const imgs = track(3).match(/<img [^>]*>/g) ?? [];
    expect(imgs.map((img) => /fetchPriority="high"/i.test(img))).toEqual([true, false, false, false]);
    expect((track(3, false).match(/fetchPriority="high"/gi) ?? []).length).toBe(0);
  });

  it("offers 320, 480 and 640 px copies of a Cloudinary card photo, and nothing for other photos", () => {
    expect(cardSrcSet(CDN + "a")).toBe(`${CDN.replace("w_640", "w_320")}a 320w, ${CDN.replace("w_640", "w_480")}a 480w, ${CDN}a 640w`);
    expect(cardSrcSet("/placeholders/profiles/01.webp")).toBeUndefined();
  });
});

describe("H23.6 city dropdown", () => {
  const cities = [
    { slug: "mumbai", name: "Mumbai", stateSlug: "maharashtra" },
    { slug: "pune", name: "Pune", stateSlug: "maharashtra" },
    { slug: "surat", name: "Surat", stateSlug: "gujarat" },
  ];
  const labels = listingLabels((key: string) => key);
  const base = { categorySlug: "meetups", categories: [], states: [], cities, districts: [], labels };

  it("lists only the cities of the state on a state or city page", () => {
    const picked = placeSelects({ ...base, stateSlug: "maharashtra", citySlug: "mumbai" }).cities.map((c) => c.value);
    expect(picked).toEqual(["", "mumbai", "pune"]);
  });

  it("lists every city when no state is chosen", () => {
    expect(placeSelects(base).cities.map((c) => c.value)).toEqual(["", "mumbai", "pune", "surat"]);
  });
});

describe("H23.6 blog article schema", () => {
  it("treats a team byline as the organisation and adds the summary and language", () => {
    const node = blogPostingNode({ headline: "Meet people", url: "https://x.test/blog/a/", author: "Tharkoo Team", description: "Short summary." });
    expect(node.author["@type"]).toBe("Organization");
    expect(node).toMatchObject({ description: "Short summary.", inLanguage: "en-IN" });
  });
});

describe("H23.6 article FAQ", () => {
  it("turns question headings and the text under them into a FAQPage", async () => {
    const { articleFaq } = await import("@/lib/seo/schema");
    const faq = articleFaq("Intro.\n\n## Is it free?\nYes, the first 3 ads are [free](/help/credits/).\n\n## Post a meetup ad\nText.\n");
    expect(faq?.["@type"]).toBe("FAQPage");
    expect(faq?.mainEntity).toHaveLength(1);
    expect(JSON.stringify(faq)).toContain("Yes, the first 3 ads are free.");
    expect(articleFaq("## Plain heading\nText")).toBeNull();
  });
});

describe("H24.3 city page links to its guide", () => {
  it("adds a guide link to a top city intro when an article exists", async () => {
    const { cityGuide, guideSlugs } = await import("@/lib/seo/city-guide");
    expect(guideSlugs("meetups", "pune")[0]).toBe("how-to-meet-new-people-in-pune");
    const copy = cityGuide({ categorySlug: "meetups", category: "Meetups", city: "Pune", citySlug: "pune", article: { href: "/blog/how-to-meet-new-people-in-pune/", title: "How to meet new people in Pune" } });
    expect(copy.intro).toContain("[How to meet new people in Pune](/blog/how-to-meet-new-people-in-pune/)");
    expect(cityGuide({ categorySlug: "meetups", category: "Meetups", city: "Pune", citySlug: "pune" }).intro).not.toContain("](");
  });
});
