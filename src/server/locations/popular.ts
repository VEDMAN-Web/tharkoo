import { refreshPublicCache } from "@/lib/cache";
import { connectDb } from "@/lib/db";
import type { AdminCtx } from "@/server/admin/context";
import { adminWrite } from "@/server/admin/write";
import { ValidationError } from "@/server/http";
import { Location } from "@/server/models";
import { DEFAULT_COUNTRY_SLUG } from "@/server/locations/country-scope";

/**
 * Popular countries: which enabled countries the header menu lists under "Popular". A country the admin has not put there is
 * still on and working (its ads show, people can post), it just sits in "All countries A to Z". India is always popular.
 * While nobody has chosen, every enabled country is popular, so a site that never opens this card looks as it always did.
 */

const SLUG = /^[a-z0-9-]{1,80}$/;
const MAX_COUNTRIES = 400;

export interface PopularCountryRow {
  id: string;
  slug: string;
  name: string;
  code: string;
  /** Whether it is under Popular now. */
  popular: boolean;
  /** India: always under Popular, so its box cannot be unticked. */
  locked: boolean;
}

interface CountryRow {
  _id: { toString(): string };
  slug: string;
  name: string;
  countryCode?: string;
  popular?: boolean;
}

async function enabledCountries(): Promise<CountryRow[]> {
  await connectDb();
  return Location.find({ type: "country", enabled: { $ne: false } })
    .select("slug name countryCode popular")
    .sort({ order: 1, name: 1, _id: 1 })
    .collation({ locale: "en", strength: 2 })
    .lean<CountryRow[]>();
}

/** The enabled countries in admin order, each with whether it is under Popular now. */
export async function loadPopularCountries(): Promise<PopularCountryRow[]> {
  await connectDb();
  const rows = await enabledCountries();
  const chosen = rows.some((row) => row.popular === true);
  return rows.map((row) => ({
    id: String(row._id),
    slug: row.slug,
    name: row.name,
    code: (row.countryCode ?? "").toUpperCase(),
    popular: !chosen || row.popular === true || row.slug === DEFAULT_COUNTRY_SLUG,
    locked: row.slug === DEFAULT_COUNTRY_SLUG,
  }));
}

/**
 * Saves the choice. `slugs` is the countries to put under Popular; `null` clears the choice (every enabled country is popular again).
 * Only enabled countries can be chosen. India is always kept.
 */
export async function savePopularCountries(ctx: AdminCtx, slugs: string[] | null): Promise<{ popular: number }> {
  await connectDb();
  const rows = await enabledCountries();
  if (slugs !== null) {
    if (!Array.isArray(slugs) || slugs.length > MAX_COUNTRIES || !slugs.every((slug) => typeof slug === "string" && SLUG.test(slug))) {
      throw new ValidationError("Choose countries from the list.");
    }
    const known = new Set(rows.map((row) => row.slug));
    if (!slugs.every((slug) => known.has(slug))) throw new ValidationError("Only countries that are on can be popular.");
  }
  const wanted = slugs === null ? null : new Set([...slugs, DEFAULT_COUNTRY_SLUG]);
  const now = await loadPopularCountries();
  const nowSlugs = now.filter((row) => row.popular).map((row) => row.slug);
  const label = wanted === null ? "Popular countries (all on)" : `Popular countries (${wanted.size})`;

  await adminWrite(ctx, {
    perm: "catalogue.edit",
    action: "location.popular",
    target: { type: "Location", id: rows[0] ? String(rows[0]._id) : "countries", label },
    before: async () => ({ popular: nowSlugs.slice(0, 300) }),
    apply: async () => {
      if (rows.length > 0) {
        const changedAt = new Date();
        // Straight to the collection: the write must never be dropped because a running process holds an older copy of the model.
        const result = await Location.collection.bulkWrite(
          rows.map((row) => ({
            updateOne: {
              filter: { _id: row._id },
              // H25.6: updatedAt too, so the in-memory place list sees the change (it reloads when the newest updatedAt moves).
              update: wanted === null ? { $unset: { popular: "" }, $set: { updatedAt: changedAt } } : { $set: { popular: wanted.has(row.slug), updatedAt: changedAt } },
            },
          })) as never,
        );
        if (result.matchedCount !== rows.length) throw new ValidationError("Some countries could not be saved. Reload the page and try again.");
      }
      const after = wanted === null ? rows.map((row) => row.slug) : [...wanted];
      return { after: { popular: after.slice(0, 300) }, result: null, summary: wanted === null ? "Put every country that is on under Popular" : `Set ${wanted.size} countries under Popular` };
    },
  });
  await refreshPublicCache();
  return { popular: wanted === null ? rows.length : wanted.size };
}
