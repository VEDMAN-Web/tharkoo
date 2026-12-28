import Link from "next/link";
import type { Metadata } from "next";
import { getBlogPosts } from "@/lib/queries";
import { canonical } from "@/lib/seo";
import { pagedText, withPagination } from "@/lib/seo/pagination";
import { JsonLd } from "@/lib/jsonld";
import { blogIndexJsonLd } from "@/lib/seo/home-blog";
import { Container } from "@/components/ui/Container";
import { BlogList } from "@/components/new/BlogView";
import { coverOf } from "@/components/new/blog-cover-data";
import { blogPath } from "@/lib/urls";
import { withUrlSeo } from "@/lib/seo/override";
import { getPaths } from "@/server/urls/service";
import { newDesignOn } from "@/server/site-links/new-design";

export const revalidate = 300;

const PAGE_SIZE = 9;

type BlogQuery = Promise<{ category?: string; page?: string }>;

/** H27.1: page 2 and later of the full list are pages of their own for search engines. A category view still points to the list. */
export async function generateMetadata({ searchParams }: { searchParams: BlogQuery }): Promise<Metadata> {
  const [paths, { category = "", page: pageParam = "1" }] = await Promise.all([getPaths(), searchParams]);
  const root = blogPath(paths);
  const pages = category ? 1 : Math.max(1, Math.ceil((await getBlogPosts()).length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(pageParam)) || 1));
  const meta = await withUrlSeo(root, {
    title: pagedText("Tharkoo Guides: meet people and make friends in India | Tharkoo", page),
    description: "Practical guides to meeting new people, making friends and staying safe in Indian cities: hobby groups, events, volunteering and local tips.",
    path: page > 1 ? `${root}?page=${page}` : root,
    ...(page > 1 ? { canonicalUrl: canonical(`${root}?page=${page}`) } : {}),
  });
  const paged = withPagination(meta, root, page, pages);
  return { ...paged, alternates: { ...paged.alternates, types: { "application/rss+xml": canonical("/feed.xml") } } };
}

export default async function Blog({ searchParams }: { searchParams: BlogQuery }) {
  const [{ category = "", page: pageParam = "1" }, posts, paths, newDesign] = await Promise.all([searchParams, getBlogPosts(), getPaths(), newDesignOn()]);
  if (newDesign) {
    const categories = [...new Set(posts.map((post) => post.category || "").filter(Boolean))];
    const matching = category ? posts.filter((post) => post.category === category) : posts;
    const pages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
    const page = Math.min(pages, Math.max(1, Number(pageParam) || 1));
    const visible = matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    return (
      <>
      <JsonLd data={blogIndexJsonLd({ name: "Tharkoo Blog", path: blogPath(paths), posts: visible.map((post) => ({ title: post.title || "Untitled", path: blogPath(paths, post.slug) })) })} />
      <BlogList
        posts={visible.map((post) => ({
          slug: post.slug || "",
          title: post.title || "Untitled",
          date: post.date || "",
          body: post.body || "",
          category: post.category || "",
          cover: coverOf(post),
          href: blogPath(paths, post.slug),
        }))}
        categories={categories}
        active={category}
        page={page}
        pages={pages}
        basePath={blogPath(paths)}
      />
      </>
    );
  }
  return (
    <Container className="py-8">
      <JsonLd data={blogIndexJsonLd({ name: "Tharkoo Blog", path: blogPath(paths), posts: posts.map((post) => ({ title: post.title || "Untitled", path: blogPath(paths, post.slug) })) })} />
      <h1 className="t-h1">Tharkoo Blog</h1>
      <ul className="mt-6 grid gap-4">
        {posts.map((post) => (
          <li key={post.slug} className="rounded-lg border border-line p-4">
            <p className="t-caption text-muted">{post.date}</p>
            <Link href={blogPath(paths, post.slug)} prefetch={false} className="t-h3 text-accent">
              {post.title}
            </Link>
          </li>
        ))}
      </ul>
    </Container>
  );
}
