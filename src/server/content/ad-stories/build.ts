import { CITY_NOTES } from "@/lib/seo/top-cities";
import type { FieldDefinition } from "@/server/shared/fields";
import { toSlug } from "@/server/shared/slug";

/**
 * H26.1: writes the draft from the facts of one ad: what it is, where, the price and the options the seller picked. The seller's own
 * description is not copied, and no name, phone number or photo is used. The editor adds the rest before publishing.
 */

export type StoryFacts = {
  title: string;
  code: string;
  address: string;
  price: number | null;
  category: { name: string; slug: string; kind: string; fields: FieldDefinition[] };
  city: { name: string; slug: string };
  area: string;
  attributes: Record<string, unknown>;
};

const TIPS: Record<string, string[]> = {
  property: ["Visit the place in person before you pay anything.", "Ask to see the owner's papers and get the rent, deposit and notice period in writing."],
  vehicle: ["See the vehicle in daylight and take a short test drive.", "Match the registration papers with the number plate, and check the insurance and any unpaid loan."],
  job: ["A real employer does not ask you for money to give you a job.", "Ask for the salary, the hours and the place of work in writing before you join."],
  goods: ["Meet in a public place and check the item before you pay.", "Ask for the bill or the warranty card when there is one."],
  service: ["Ask for the full price, and what it includes, before you book.", "Ask how long it takes and what happens if you need to change the time."],
};

/** One tidy line: no phone numbers or long numbers, no dashes used as punctuation, no brackets that could turn into a link. */
export function cleanLine(value: string, max = 90): string {
  const text = value
    .normalize("NFKC")
    .replace(/(?:\+?\d[\s().-]?){8,}/g, " ")
    .replace(/[\u2013\u2014]/g, ",")
    .replace(/[^\p{L}\p{M}\p{N}\s.,&/%+'()-]/gu, " ")
    .replace(/\s+([,.])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return text.length <= max ? text : `${text.slice(0, max).replace(/\s+\S*$/, "")}`;
}

/** The choices the seller picked, as "Label: value". Free text the seller typed is left out. */
export function factLines(fields: FieldDefinition[], attributes: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const field of [...fields].filter((item) => item.enabled !== false).sort((a, b) => a.order - b.order)) {
    const value = attributes[field.key];
    const label = (option: string) => field.optionLabels?.[option] || option;
    let text = "";
    if (field.type === "select" && typeof value === "string" && field.options.includes(value)) text = label(value);
    else if (field.type === "multiselect" && Array.isArray(value)) text = value.filter((item): item is string => typeof item === "string" && field.options.includes(item)).map(label).join(", ");
    else if (field.type === "number" && typeof value === "number") text = `${value.toLocaleString("en-IN")}${field.unit ? ` ${field.unit}` : ""}`;
    else if ((field.type === "boolean" || field.type === "bool") && value === true) text = "Yes";
    if (text) out.push(`${field.label}: ${cleanLine(text, 200)}`);
  }
  return out;
}

export function buildStory(ad: StoryFacts): { title: string; slug: string; body: string } {
  const name = cleanLine(ad.title, 70);
  const place = ad.area ? `${ad.area}, ${ad.city.name}` : ad.city.name;
  const facts = factLines(ad.category.fields, ad.attributes);
  if (ad.price) facts.unshift(`Price: ₹${ad.price.toLocaleString("en-IN")}`);
  const note = CITY_NOTES[ad.city.slug];
  const lines = [
    `${name} is listed on Tharkoo under ${ad.category.name} in ${place}. This is a short look at what the advertiser offers and what to ask before you decide.`,
    `[See the full ad with photos](${ad.address})`,
    ...(facts.length ? ["## The main details", ...facts] : []),
    `## About the area`,
    ...(note ? [`${note}.`] : []),
    `You can compare it with other ads for [${ad.category.name} in ${ad.city.name}](/${ad.category.slug}/${ad.city.slug}/).`,
    "## Before you decide",
    ...(TIPS[ad.category.kind] ?? TIPS.service),
    "More advice is on our [safety page](/safety/).",
  ];
  return { title: `${name} in ${place}`.slice(0, 120), slug: `${toSlug(`${name} ${ad.city.name}`, 60)}-${ad.code}`, body: lines.join("\n\n") };
}
