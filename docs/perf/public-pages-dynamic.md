# Why the category and city pages are not cached (fix C)

Date: 7 Dec 2026. Branch `fix/origin-perf-locations`.

## What we see

On prod, `/<category>/`, `/<category>/<city>/`, `/<category>/<city>/<area>/` and `/cities/<city>/` answer with
`Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate`, even though each page exports
`revalidate = 300`. Cloudflare therefore never keeps them, and every crawler hit renders the page on the origin.

## Why

A page that reads a request-time value is rendered per request, and Next then ignores `revalidate` and sends
`private, no-store`. These pages read two:

1. **`searchParams`**. Each page and its `generateMetadata` await `searchParams` (pagination `?page=`, the filter
   chips `?photos=`, `?verified=`, attribute filters, sort). Those values change the ads list, the canonical and the
   robots tag, so the page needs them.
2. **The `site_country` cookie**. Each page calls `chosenCountrySlug()` (`src/server/locations/chosen-country.ts`),
   which reads `cookies()`. A visitor who picked a country other than India sees only that country's places and ads.

Either one alone makes the route dynamic. The root layout is not the cause (`connection()` only runs when
`MONGODB_URI` is missing, which is the build-without-DB case), and no shared loader reads `headers()` or `cookies()`.

## Why it is not switched to ISR in this branch

Making these routes static would serve one visitor's country choice, or one filter or page number, to everyone:

- with the cookie, the cached HTML of a visitor who chose Thailand would be served to visitors in India;
- with `searchParams`, `?page=2` and the filtered views would collapse into the unfiltered page (wrong content and a
  wrong canonical for search engines).

So removing the dynamic reads is a product change, not a safe perf tweak. The safe part done in this branch is to make
each dynamic render cheap: fix A keeps the place list in memory for hours (a cold load used to cost about 43 s on prod),
and fix B takes the sitemap files off the full place read. With those, a dynamic render measured 1 to 3.5 s on prod with a
warm cache (07 Dec, 08:27 IST), and it no longer has a 43 s cold path.

## Plan for a real fix (needs product sign-off)

1. **Country choice out of the cookie for public pages.** Either put the country in the path (`/th/<category>/...`,
   India staying at the root), or keep the cookie but apply it on the client only (the server renders the default India
   view, and the client narrows the lists after hydration). Either one removes `cookies()` from the render.
2. **Unfiltered first page as ISR.** Split the render: the bare path (no query string) is drawn by the static page; a
   request with `?page=` or filters is rewritten by `src/proxy.ts` to a separate dynamic route (for example
   `/_filtered/<category>/<city>/?...`) that keeps today's behaviour. Search engines mostly crawl the bare path.
3. **Then** drop the `searchParams` and `cookies()` reads from the static pages, keep `revalidate = 300`, and check
   `next build` lists them as ISR. Add a Cloudflare cache rule for HTML that bypasses requests with the session cookie.

Until then, a Cloudflare rule that caches these HTML pages is NOT safe (the per-country and per-filter variants would
leak between visitors), except for requests that have neither the `site_country` cookie nor a query string.
