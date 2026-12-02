import { cached } from "@/lib/cache";
import { handle, requestIdFrom, success } from "@/server/http";
import { placesOfCountrySlug } from "@/server/locations/site-country";
import { rateLimited } from "@/server/search/rate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9-]{1,80}$/;

/**
 * The states and cities of one enabled country, for the Home search that opens on another country than the one the page was
 * built for. The page holds India's; this answers for any other country when a visitor chooses it. An unknown or disabled
 * country answers with empty lists.
 */
async function route(request: Request) {
  const requestId = requestIdFrom(request);
  const limited = rateLimited(request, "country-places", requestId);
  if (limited) return limited;
  const country = new URL(request.url).searchParams.get("country") ?? "";
  const places = SLUG.test(country)
    ? await cached(`country-places:${country}`, 60_000, async () => (await placesOfCountrySlug(country)) ?? { states: [], cities: [] }, ["locations"])
    : { states: [], cities: [] };
  return Response.json(success(places, requestId), {
    headers: { "x-request-id": requestId, "cache-control": "public, max-age=60" },
  });
}

export const GET = handle(route);
