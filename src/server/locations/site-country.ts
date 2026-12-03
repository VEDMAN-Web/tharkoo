import { connectDb } from "@/lib/db";
import { loadLocations } from "@/server/locations/service";
import { countryOptionsFrom, DEFAULT_COUNTRY_SLUG, placesOfCountry, type CountryOption, type ScopedPlace } from "@/server/locations/country-scope";
import { loadCountryDirectory } from "@/server/locations/countries";

/**
 * Every enabled country. Only the default country (India) carries its states and cities, because the page is built once for
 * everybody (no cookie read, so it stays cacheable). For any other country `placesIncluded` is false and the lists are
 * empty: the browser asks `/api/country-places` for them when that country is chosen. With many countries enabled, putting
 * every country's places in the page made it over a megabyte.
 */
export interface CountryPlaces extends CountryOption {
  states: ScopedPlace[];
  cities: ScopedPlace[];
  placesIncluded: boolean;
}

export async function countryPlaces(): Promise<CountryPlaces[]> {
  await connectDb();
  const rows = await loadLocations();
  return countryOptionsFrom(rows).map((option) =>
    option.slug === DEFAULT_COUNTRY_SLUG
      ? { ...option, ...placesOfCountry(rows, option.slug), placesIncluded: true }
      : { ...option, states: [], cities: [], placesIncluded: false },
  );
}

/** The states and cities of one enabled country, or null when the country is unknown or not enabled. */
export async function placesOfCountrySlug(countrySlug: string): Promise<{ states: ScopedPlace[]; cities: ScopedPlace[] } | null> {
  await connectDb();
  const rows = await loadLocations();
  if (!countryOptionsFrom(rows).some((option) => option.slug === countrySlug)) return null;
  return placesOfCountry(rows, countrySlug);
}

/** An enabled country with its live ad count (the header country menu shows flag and name only). */
export interface CountryChoice extends CountryOption {
  ads: number;
}

/** The enabled countries in admin order, each with its live ad count. */
export async function countryChoices(): Promise<CountryChoice[]> {
  await connectDb();
  const [rows, directory] = await Promise.all([loadLocations(), loadCountryDirectory()]);
  const counts = new Map(directory.map((country) => [country.slug, country.count]));
  return countryOptionsFrom(rows).map((option) => ({ ...option, ads: counts.get(option.slug) ?? 0 }));
}
