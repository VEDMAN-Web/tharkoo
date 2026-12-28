import type { ReactNode } from "react";
import Link from "next/link";
import { ARTICLE_LINK, articleBlocks } from "@/lib/content/article-blocks";

/** H23.2: an article paragraph may link inside the site with [words](/path/). H27.1: and to a source with [words](https://...). */
export function withLinks(paragraph: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of paragraph.matchAll(ARTICLE_LINK)) {
    const at = match.index ?? 0;
    if (at > last) out.push(paragraph.slice(last, at));
    out.push(
      match[2].startsWith("/") ? (
        <Link key={at} href={match[2]} prefetch={false}>
          {match[1]}
        </Link>
      ) : (
        <a key={at} href={match[2]} target="_blank" rel="noopener">
          {match[1]}
        </a>
      ),
    );
    last = at + match[0].length;
  }
  if (last < paragraph.length) out.push(paragraph.slice(last));
  return out;
}

/** The paragraphs, lists and tables of one part of an article. */
export function ArticleText({ paragraphs }: { paragraphs: readonly string[] }) {
  return articleBlocks(paragraphs).map((block, index) => {
    if (block.kind === "p") return <p key={index}>{withLinks(block.text)}</p>;
    if (block.kind === "list") {
      const items = block.items.map((item, at) => <li key={at}>{withLinks(item)}</li>);
      return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>;
    }
    return (
      <div key={index} className="tkp-table" role="region" aria-label={block.head.join(", ")} tabIndex={0}>
        <table>
          <thead>
            <tr>{block.head.map((cell, at) => <th key={at} scope="col">{withLinks(cell)}</th>)}</tr>
          </thead>
          <tbody>
            {block.rows.map((row, at) => (
              <tr key={at}>{row.map((cell, col) => (col === 0 ? <th key={col} scope="row">{withLinks(cell)}</th> : <td key={col}>{withLinks(cell)}</td>))}</tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  });
}
