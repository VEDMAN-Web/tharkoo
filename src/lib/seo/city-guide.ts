import type { LandingCopy } from "./landing";
import { CITY_NOTES } from "./top-cities";

/** H23.1: the written guide for a top city page (category × city), so the page is useful before many ads are posted. */
export interface CityGuideInput {
  categorySlug: string;
  category: string;
  city: string;
  citySlug: string;
  state?: string;
  districts?: string[];
  count?: number;
  site?: string;
  /** H24.3: a matching article; the intro links to it so readers and Google find the guide. */
  article?: { href: string; title: string } | null;
}

/** H24.3: which guide a city page links to, most specific first. */
export function guideSlugs(categorySlug: string, citySlug: string): string[] {
  if (categorySlug === "meetups") return [`how-to-meet-new-people-in-${citySlug}`, "how-to-make-friends-in-a-new-city-in-india"];
  if (categorySlug === "spa") return ["how-to-choose-a-good-spa-in-india"];
  if (categorySlug === "transgender") return ["lgbtq-community-in-india-how-to-connect"];
  return [];
}

interface Angle {
  title: (city: string) => string;
  description: (city: string, site: string) => string;
  lead: (city: string) => string;
  how: (city: string) => string;
  faqs: (city: string, site: string) => { q: string; a: string }[];
}

const ANGLES: Record<string, Angle> = {
  meetups: {
    title: (city) => `Meetups in ${city}: Meet New People & Make Friends`,
    description: (city, site) => `Meet new people in ${city}. Browse meetup ads from adults in your city on ${site}, see photos and age, and message the people you like. Free to browse.`,
    lead: (city) => `Looking to meet new people in ${city}? Meetup ads on Tharkoo come from adults (18+) in the city who want company for a coffee, a walk, a movie, a trip or simply a good conversation.`,
    how: (city) => `Each ad shows the person's name, age, photos and what they are looking for, so you can decide quickly. Open an ad, read it in full and message the person directly. If you are new to ${city} or want to widen your circle, posting your own meetup ad takes a few minutes, and your first ads are free.`,
    faqs: (city, site) => [
      { q: `How can I meet new people in ${city}?`, a: `Browse the meetup ads for ${city} on ${site}, open the ones that match what you are looking for and send a message. You can also post your own ad so people in ${city} can find you.` },
      { q: `Is ${site} free to use in ${city}?`, a: `Browsing and messaging are free. Your first ads are free to post; after that an ad costs a small number of credits, and you only pay to promote an ad to the top.` },
      { q: `Who can post a meetup ad in ${city}?`, a: `Any adult aged 18 or over. Every ad shows the age of the person who posted it, and ads that break the rules are removed.` },
      { q: `How do I stay safe when meeting someone from ${city}?`, a: `Meet in a public place first, tell a friend where you are going, never send money in advance and report any ad that looks fake. Read the safety tips on ${site} before your first meeting.` },
    ],
  },
  spa: {
    title: (city) => `Spa & Salon in ${city}: Massage, Beauty & Wellness`,
    description: (city, site) => `Find spas and salons in ${city}: wellness massage, beauty, hair and skin care. Compare photos, areas and offers on ${site} and contact them directly.`,
    lead: (city) => `Find a spa or salon in ${city} for a relaxing wellness massage, a haircut, a facial or full beauty care. Ads come from spas, salons and therapists across the city.`,
    how: (city) => `Each ad shows photos, the area of ${city}, the services on offer and how to get in touch, so you can compare before you book. Salon and spa owners in ${city} can post their own ad in a few minutes and promote it to the top when they want more customers.`,
    faqs: (city, site) => [
      { q: `How do I find a good spa in ${city}?`, a: `Browse the Spa & Salon ads for ${city} on ${site}, compare the photos, services and areas, and contact the spa directly to ask about timings and prices.` },
      { q: `Can I find a salon near me in ${city}?`, a: `Yes. Ads show the area of ${city} where the salon or spa is based, so you can pick one close to you.` },
      { q: `How can my spa or salon in ${city} get more customers?`, a: `Post an ad on ${site} with clear photos and your services. Your first ads are free, and you can promote an ad to the top of the ${city} page for more views.` },
      { q: `What kind of spa ads are allowed on ${site}?`, a: `Only genuine wellness, massage and beauty services. Ads that offer anything else are removed.` },
    ],
  },
  transgender: {
    title: (city) => `LGBTQ+ Community in ${city}: Meet Gay, Trans & Queer People`,
    description: (city, site) => `Connect with the LGBTQ+ community in ${city}. Meet gay, lesbian, bisexual, trans and queer people, make friends and find support on ${site}.`,
    lead: (city) => `A space for the LGBTQ+ community in ${city}: gay, lesbian, bisexual, trans, non-binary and queer people looking for friends, company, dates or simply people who understand.`,
    how: (city) => `Each ad shows the person's name, age and photos, and you message people directly. Post your own ad to be found by others in ${city}. You decide what to share, and any ad that is abusive or fake can be reported and removed.`,
    faqs: (city, site) => [
      { q: `How can I meet LGBTQ+ people in ${city}?`, a: `Browse the LGBTQ+ Community ads for ${city} on ${site} and message the people you connect with, or post your own ad so others can find you.` },
      { q: `Is it safe to post an LGBTQ+ ad in ${city}?`, a: `You choose what goes in your ad and how people contact you. Meet in public places first, and report any ad or message that feels unsafe.` },
      { q: `Who can post in the LGBTQ+ Community in ${city}?`, a: `Any adult aged 18 or over. Ads must be respectful; hate, harassment and paid services are not allowed.` },
      { q: `Is ${site} free for the LGBTQ+ community?`, a: `Browsing and messaging are free, and your first ads are free to post.` },
    ],
  },
};

function hash(value: string) {
  let n = 0;
  for (const char of value) n = (n * 33 + char.charCodeAt(0)) >>> 0;
  return n;
}

const PLACE_LINES = [
  (city: string, state: string) => `${city} is one of the biggest cities in ${state}, and new ads are posted here every week.`,
  (city: string, state: string) => `With people from all over ${state} living and working in ${city}, there is always someone new to meet.`,
  (city: string, state: string) => `Ads on this page are for ${city} and the towns around it in ${state}.`,
];

function genericAngle(category: string): Angle {
  return {
    title: (city) => `${category} in ${city}`,
    description: (city, site) => `${category} ads in ${city} on ${site}. Browse photos, compare ads and contact people directly.`,
    lead: (city) => `Browse ${category.toLowerCase()} ads in ${city}, posted by people and businesses in the city.`,
    how: () => `Open an ad to see its photos and full details, then contact the person who posted it. Posting your own ad takes a few minutes.`,
    faqs: (city, site) => [
      { q: `How do I find ${category.toLowerCase()} ads in ${city}?`, a: `Browse this page on ${site} and open the ads that match what you need.` },
      { q: `How do I post a ${category.toLowerCase()} ad in ${city}?`, a: `Create an account, add photos and details, and publish. Your first ads are free.` },
    ],
  };
}

export function cityGuide(input: CityGuideInput): LandingCopy {
  const site = input.site || "Tharkoo";
  const angle = ANGLES[input.categorySlug] ?? genericAngle(input.category);
  const state = input.state?.trim() || "India";
  const note = CITY_NOTES[input.citySlug];
  const placeLine = (PLACE_LINES[hash(`${input.categorySlug}|${input.citySlug}`) % PLACE_LINES.length] ?? PLACE_LINES[0])(input.city, state);
  const areas = (input.districts || []).filter(Boolean).slice(0, 4);
  const areaLine = areas.length ? ` Ads come from across the city, including ${areas.join(", ")}.` : "";
  const count = input.count ?? 0;
  const liveLine = count > 0 ? ` Right now ${count} live ${count === 1 ? "ad is" : "ads are"} listed here, newest and promoted ads first.` : " New ads appear here as soon as they are posted, with promoted ads at the top.";
  const guide = input.article ? ` Read our guide: [${input.article.title.replace(/[[\]()]/g, "")}](${input.article.href}).` : "";
  const intro = `${angle.lead(input.city)} ${note ? `${note}. ` : ""}${placeLine}${areaLine}${liveLine} ${angle.how(input.city)}${guide}`;
  const h1 = `${input.category} in ${input.city}`;
  return {
    h1,
    title: `${angle.title(input.city)} | ${site}`,
    description: angle.description(input.city, site).slice(0, 160),
    intro,
    faqs: angle.faqs(input.city, site),
  };
}
