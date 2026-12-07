import type { ReactNode } from "react";
import Link from "next/link";
import { PageBand } from "./PageParts";
import type { LegalSection } from "./legal-copy";

export type LegalCrumb = { label: string; href?: string };

export function LegalView({
  crumbs,
  title,
  updated,
  updatedPrefix = "Last updated",
  minutes,
  author,
  summary,
  sections,
  askHref,
  askLabel,
  cover,
  body,
}: {
  crumbs: LegalCrumb[];
  title: string;
  updated: string;
  updatedPrefix?: string;
  minutes: number;
  author?: string;
  summary?: string;
  sections: LegalSection[];
  askHref: string;
  askLabel: string;
  cover?: ReactNode;
  /** H17.14: ready-made content (the approved legal text) drawn instead of the sections. */
  body?: ReactNode;
}) {
  const withHeadings = sections.filter((section) => section.heading);
  return (
    <>
      <PageBand crumbs={crumbs} title={title} strong>
        <div className="tkp-pills">
          {updated ? <span className="tkp-pill">{updatedPrefix} {updated}</span> : null}
          <span className="tkp-pill">{minutes} min read</span>
          {author ? <span className="tkp-pill">{author}</span> : null}
        </div>
      </PageBand>

      <div className={withHeadings.length ? "tkp-legal" : "tkp-legal tkp-legal-solo"}>
        {cover}
        {withHeadings.length ? (
          <aside className="tkp-toc tkp-glass tkp-toc-hide-xs" aria-label="On this page">
            <p className="tkp-toc-title">On this page</p>
            <nav>
              {withHeadings.map((section) => (
                <a key={section.id} href={`#${section.id}`}>
                  {section.heading}
                </a>
              ))}
            </nav>
          </aside>
        ) : null}

        <article className="tkp-article">
          {summary ? (
            <div className="tkp-summary">
              <strong>In short:</strong> {summary}
            </div>
          ) : null}
          {body ?? sections.map((section) => (
            <section key={section.id} id={section.id === "intro" ? undefined : section.id}>
              {section.heading ? <h2>{section.heading}</h2> : null}
              {section.paragraphs.map((paragraph, index) => (
                <p key={`${section.id}-${index}`}>{withLinks(paragraph)}</p>
              ))}
            </section>
          ))}
          <div className="tkp-ask">
            <span>{askLabel}</span>
            <Link className="tkp-btn" href={askHref}>
              Contact us
            </Link>
          </div>
        </article>
      </div>
    </>
  );
}

/**
 * Markdown links [text](url) in a blog (or listing) paragraph. The url is only turned into a
 * link when it is http(s) or a relative path (/path, ./, ../, #anchor). javascript:, data:,
 * vbscript: and any other scheme are dropped, including odd case or whitespace. A dropped
 * link is shown as escaped plain text (the [text](url) itself). React text nodes and
 * attributes escape HTML, so typed markup cannot become a tag.
 */
const LINK = /\[([^\]]{1,300})\]\(([^)\n]{1,2048})\)/g;
const WHITESPACE_AND_CONTROLS = /[\s\u0000-\u001f\u007f-\u009f\ufeff]+/g;

/** The href to use, or "" when the url must not become a link. */
export function safeMarkdownHref(raw: string | undefined): string {
  if (!raw) return "";
  const href = raw.trim();
  if (!href || href.length > 2048 || href.includes("\\")) return "";
  const compact = href.replace(WHITESPACE_AND_CONTROLS, "");
  if (!compact) return "";
  const slash = compact.search(/[/]/);
  const colon = compact.indexOf(":");
  const scheme = colon > 0 && (slash === -1 || colon < slash) ? compact.slice(0, colon).toLowerCase() : "";
  if (scheme) {
    if (scheme !== "http" && scheme !== "https") return "";
    try {
      const url = new URL(compact);
      if (url.protocol !== "http:" && url.protocol !== "https:") return "";
      url.username = "";
      url.password = "";
      return url.toString();
    } catch {
      return "";
    }
  }
  if (href.startsWith("/") && !href.startsWith("//")) return href;
  if (/^(#|\.\/|\.\.\/)/.test(href)) return href;
  return "";
}

export function withLinks(paragraph: string): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  const pushLink = (at: number, text: string, href: string) => {
    const external = href.startsWith("http://") || href.startsWith("https://");
    out.push(
      external ? (
        <a key={at} href={href} rel="noopener noreferrer" target="_blank">
          {text}
        </a>
      ) : href.startsWith("/") ? (
        <Link key={at} href={href} prefetch={false}>
          {text}
        </Link>
      ) : (
        <a key={at} href={href}>
          {text}
        </a>
      ),
    );
  };
  while (i < paragraph.length) {
    const mid = paragraph.indexOf("](", i);
    if (mid === -1) {
      out.push(paragraph.slice(i));
      break;
    }
    const open = paragraph.lastIndexOf("[", mid);
    const close = paragraph.indexOf(")", mid + 2);
    const text = open >= i ? paragraph.slice(open + 1, mid) : "";
    const rawHref = close === -1 ? "" : paragraph.slice(mid + 2, close);
    const usable =
      open >= i &&
      close !== -1 &&
      text.length > 0 &&
      text.length <= 300 &&
      !text.includes("\n") &&
      rawHref.length > 0 &&
      rawHref.length <= 2048 &&
      !rawHref.includes("\n");
    if (!usable) {
      out.push(paragraph.slice(i, mid + 2));
      i = mid + 2;
      continue;
    }
    if (open > i) out.push(paragraph.slice(i, open));
    const href = safeMarkdownHref(rawHref);
    if (href) pushLink(open, text, href);
    else out.push(paragraph.slice(open, close + 1));
    i = close + 1;
  }
  return out;
}
