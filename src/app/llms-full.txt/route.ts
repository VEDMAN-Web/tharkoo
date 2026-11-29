import { fallbackLanding } from "@/lib/seo/landing";
import { getBlogPosts, getCategories, getTopCities } from "@/lib/queries";
import { canonical } from "@/lib/seo";
import { blogDescription } from "@/lib/seo/home-blog";
import { blogPath } from "@/lib/urls";
import { getPaths } from "@/server/urls/service";
import { getSeoSettings } from "@/app/admin/seo/settings/store";
import { DEFAULT_SEO_SETTINGS, llmsExtra } from "@/app/admin/seo/settings/rules";

export const revalidate = 300;

export async function GET() {
  const extra = llmsExtra(await getSeoSettings().catch(() => DEFAULT_SEO_SETTINGS));
  let blocks: string[] = ["# Tharkoo", "", extra.intro ?? "Short answers from public city pages. No account data is included."];
  try {
    const [categories, cities] = await Promise.all([getCategories(), getTopCities()]);
    for (const cat of categories.slice(0, 6)) {
      for (const city of cities.slice(0, 4)) {
        const copy = fallbackLanding({
          category: cat.name || cat.slug || "Classifieds",
          city: city.name || city.slug,
          count: 1,
          indexable: true,
          site: "Tharkoo",
        });
        blocks.push("", `## ${copy.h1}`, copy.intro);
      }
    }
    // H23.6: each published guide as a short answer with its link.
    const [posts, paths] = await Promise.all([getBlogPosts().catch(() => []), getPaths()]);
    for (const post of posts) {
      if (!post.slug || !post.title) continue;
      const summary = blogDescription(String(post.body || ""));
      blocks.push("", `## ${post.title}`, summary, `Read more: ${canonical(blogPath(paths, String(post.slug)))}`);
    }
    blocks.push(...extra.sections);
  } catch {
    blocks = ["# Tharkoo", "", "Public guides are listed in /llms.txt."];
  }
  return new Response(blocks.join("\n"), { headers: { "content-type": "text/plain; charset=utf-8" } });
}
