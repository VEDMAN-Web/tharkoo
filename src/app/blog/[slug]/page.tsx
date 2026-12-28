import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { JsonLd } from "@/lib/jsonld";
import { getBlog, getBlogPosts } from "@/lib/queries";
import { relatedGuides } from "@/lib/content/related-guides";
import { canonical } from "@/lib/seo";
import { articleFaq, blogPostingFromPost, breadcrumbList, webPageNode } from "@/lib/seo/schema";
import { blogDescription } from "@/lib/seo/home-blog";
import { Container } from "@/components/ui/Container";
import { Prose } from "@/components/ui/Prose";
import { LegalView } from "@/components/new/LegalView";
import { ArticleText } from "@/components/new/ArticleText";
import { KeepReading } from "@/components/new/KeepReading";
import { BlogCover } from "@/components/new/BlogCover";
import { coverOf } from "@/components/new/blog-cover-data";
import { bodyParagraphs, readingMinutes, stripDevNotes, toSections } from "@/components/new/legal-copy";
import { blogPath, contactPath } from "@/lib/urls";
import { guideImagePath } from "@/lib/content/guide-image";
import { withUrlSeo, urlHeading } from "@/lib/seo/override";
import { getPaths } from "@/server/urls/service";
import { newDesignOn } from "@/server/site-links/new-design";

export const revalidate = 300;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const post = await getBlog(slug);
  if (!post) return {};
  const paths = await getPaths();
  const path = blogPath(paths, post.slug || slug);
  const postTitle = post.title || "Blog";
  const brandTitle = /\|\s*Tharkoo$/.test(postTitle) ? postTitle : `${postTitle} | Tharkoo`;
  const seoTitle = brandTitle.length < 30 ? `Blog: ${brandTitle}` : brandTitle;
  const body = blogDescription(stripDevNotes(post.body || ""));
  const seoDescription = body.length >= 70 ? body : `${postTitle} on the Tharkoo blog. Read the full article for practical tips on posting and staying safe.`;
  return withUrlSeo(path, {
    title: seoTitle,
    description: seoDescription,
    path,
    image: coverOf(post)?.src || canonical(guideImagePath(post.slug || slug)),
  });
}

export default async function BlogPostPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [post, paths, newDesign] = await Promise.all([getBlog(slug), getPaths(), newDesignOn()]);
  if (!post) notFound();
  const path = blogPath(paths, post.slug || slug);
  const heading = await urlHeading(path, post.title || "Blog");
  const fallbackImage = canonical(guideImagePath(post.slug || slug));
  const guides = (await getBlogPosts()).flatMap((row) => (row.slug && row.title ? [{ slug: row.slug, title: row.title, category: row.category }] : []));
  const more = relatedGuides(post.slug || slug, guides).map((guide) => ({ title: guide.title, href: blogPath(paths, guide.slug) }));
  const jsonLd = (
    <JsonLd
      data={[
        webPageNode({ name: heading, path, siteName: "Tharkoo" }),
        blogPostingFromPost(
          { title: heading, date: post.date, updatedAt: post.updatedAt, author: post.author, cover: post.cover, description: blogDescription(stripDevNotes(post.body || "")) || undefined },
          canonical(path),
          fallbackImage,
        ),
        // H23.6: Home > Blog > article, so search and AI answers show where the article sits.
        breadcrumbList([
          { name: "Tharkoo", path: "/" },
          { name: "Blog", path: blogPath(paths) },
          { name: heading, path },
        ]),
        // H23.6: the article's question headings and their answers, for answer engines.
        ...(() => {
          const faq = articleFaq(stripDevNotes(post.body || ""));
          return faq ? [faq] : [];
        })(),
      ]}
    />
  );
  if (newDesign) {
    const paragraphs = bodyParagraphs(post.body);
    return (
      <>
        {jsonLd}
        <LegalView
          crumbs={[{ label: "Tharkoo India", href: "/" }, { label: "Blog", href: blogPath(paths) }, { label: heading }]}
          title={heading}
          updated={post.date || ""}
          updatedPrefix="Published"
          minutes={readingMinutes(paragraphs)}
          author={post.author || undefined}
          sections={toSections(paragraphs, slug)}
          cover={<BlogCover cover={coverOf(post)} />}
          more={<KeepReading guides={more} />}
          askHref={contactPath(paths)}
          askLabel="Questions about this article?"
        />
      </>
    );
  }
  return (
    <Container className="py-8">
      {jsonLd}
      <p className="t-small">
        <Link href={blogPath(paths)} className="text-accent">Tharkoo Blog</Link> · {post.date} · {post.author}
      </p>
      <h1 className="t-h1 mt-2">{heading}</h1>
      <Prose className="mt-4"><ArticleText paragraphs={bodyParagraphs(post.body)} /></Prose>
    </Container>
  );
}
