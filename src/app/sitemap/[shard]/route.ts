import { adShardPage, isShard, shardEntries, sitemapXml } from "@/lib/seo/sitemaps";

/**
 * Kept for an hour (an admin save expires it sooner through refreshPublicCache). A failed build throws, so Next keeps
 * serving the last good file instead of caching an error page.
 */
export const revalidate = 3600;

/**
 * No paths are built ahead; each one is drawn on its first visit and then kept (ISR, `revalidate` above). Without this,
 * Next 16 renders a [param] route on every request and sends `private, no-store`, so `revalidate` did nothing.
 * Safe here: the file reads no cookie, header or query string.
 */
export function generateStaticParams() {
  return [];
}

export async function GET(_request: Request, ctx: { params: Promise<{ shard: string }> }) {
  const { shard } = await ctx.params;
  const adPage = adShardPage(shard);
  if (!isShard(shard) && !adPage) return new Response("Not found", { status: 404 });
  const xml = sitemapXml(adPage ? await shardEntries("ads", adPage) : await shardEntries(shard as "ads"));
  return new Response(xml, {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
