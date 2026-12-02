import { cached } from "@/lib/cache";
import { getCategories } from "@/lib/queries";
import { homeAdCardData } from "@/components/new/home-ad-data";
import { handle, requestIdFrom, success } from "@/server/http";
import { countryFromCookie } from "@/server/locations/chosen-country";
import { queryListings } from "@/server/search";
import { rateLimited } from "@/server/search/rate";
import { getPaths } from "@/server/urls/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HOME_COUNTRY_ADS = 8;

/**
 * The newest ads of one country, as the home page cards. The home page is built once for everybody (India), so a visitor
 * who chose another country asks for that country's ads here, after the page loads. India (and a missing or bad country)
 * answers with no ads: the page already holds those.
 */
async function route(request: Request) {
  const requestId = requestIdFrom(request);
  const limited = rateLimited(request, "home-ads", requestId);
  if (limited) return limited;
  const country = countryFromCookie(new URL(request.url).searchParams.get("country") ?? undefined);
  const ads = country
    ? await cached(
        `home-ads:country:${country}`,
        60_000,
        async () => {
          const [result, categories, paths] = await Promise.all([
            queryListings({ countrySlug: country, page: 1, pageSize: HOME_COUNTRY_ADS, sort: "fresh" }),
            getCategories(),
            getPaths(),
          ]);
          const names = new Map(categories.map((cat) => [cat.slug || "", cat.name || ""]));
          // The title falls back on the page side (it holds the editable "untitled" text), so an empty title goes through as "".
          return result.legacy.map((ad) => homeAdCardData(ad, names, paths, ""));
        },
        ["feed", "listings", "locations"],
      )
    : [];
  return Response.json(success({ ads }, requestId), { headers: { "x-request-id": requestId } });
}

export const GET = handle(route);
