import { cookies } from "next/headers";
import { DEFAULT_COUNTRY_SLUG, SITE_COUNTRY_COOKIE } from "@/server/locations/country-scope";

/**
 * The slug of the country the visitor chose, when it is NOT the default one; otherwise null.
 * The default country (India) and a visitor with no choice both mean "show everything as before", so those pages
 * are not narrowed. A page that calls this reads the cookie, so it is drawn per request.
 */
export function countryFromCookie(value: string | undefined): string | null {
  if (!value) return null;
  const slug = value.trim().toLowerCase();
  if (!/^[a-z0-9-]{1,60}$/.test(slug) || slug === DEFAULT_COUNTRY_SLUG) return null;
  return slug;
}

export async function chosenCountrySlug(): Promise<string | null> {
  return countryFromCookie((await cookies()).get(SITE_COUNTRY_COOKIE)?.value);
}
