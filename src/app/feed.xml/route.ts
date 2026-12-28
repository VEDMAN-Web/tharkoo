import { getBlogPosts } from "@/lib/queries";
import { canonical } from "@/lib/seo";
import { blogDescription } from "@/lib/seo/home-blog";
import { stripDevNotes } from "@/components/new/legal-copy";
import { blogPath } from "@/lib/urls";
import { getPaths } from "@/server/urls/service";

export const dynamic = "force-dynamic";

const FEED_MAX = 50;
const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
// Characters XML does not allow would break the whole feed.
const xml = (text: string) => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/[&<>"']/g, (mark) => ENTITIES[mark]);

/** H27.1: the newest guides as an RSS feed, so readers and search engines find a new one quickly. */
export async function GET() {
  const [posts, paths] = await Promise.all([getBlogPosts(), getPaths()]);
  const items = posts.filter((post) => post.slug && post.title).slice(0, FEED_MAX).map((post) => {
    const url = canonical(blogPath(paths, post.slug));
    const at = Date.parse(post.date || "");
    return [
      "<item>",
      `<title>${xml(post.title as string)}</title>`,
      `<link>${xml(url)}</link>`,
      `<guid isPermaLink="true">${xml(url)}</guid>`,
      `<description>${xml(blogDescription(stripDevNotes(post.body || "")))}</description>`,
      Number.isNaN(at) ? "" : `<pubDate>${new Date(at).toUTCString()}</pubDate>`,
      "</item>",
    ].join("");
  });
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Tharkoo Guides</title><link>${xml(canonical(blogPath(paths)))}</link><description>Practical guides to meeting people, making friends and staying safe in Indian cities.</description><language>en-IN</language><atom:link href="${xml(canonical("/feed.xml"))}" rel="self" type="application/rss+xml"/>${items.join("")}</channel></rss>\n`;
  return new Response(body, { headers: { "content-type": "application/rss+xml; charset=utf-8", "cache-control": "public, max-age=300, s-maxage=900" } });
}
