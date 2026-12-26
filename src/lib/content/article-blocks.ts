/**
 * H27.1: the shapes an article may use besides paragraphs: "- " and "1. " lists, a "| a | b |" table, and links.
 * Text only: nothing here makes HTML from what was typed, so an article can never carry markup.
 */

export type ArticleBlock =
  | { kind: "p"; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "table"; head: string[]; rows: string[][] };

/** [words](/path/) inside the site, or [words](https://...) to a source. Anything else stays plain text. */
export const ARTICLE_LINK = /\[([^\]]{1,120})\]\((\/[a-z0-9\-/]*|https:\/\/[^\s()<>"'\\]{4,300})\)/g;

/** The same text with each link shown as its words, for descriptions, feeds and structured data. */
export function plainText(text: string): string {
  return text.replace(ARTICLE_LINK, "$1");
}

/** A heading typed as "##Title##", "### Title" or right above its text becomes "## Title" on its own. */
export function tidyHeadings(body: string): string {
  return body.replace(/^[ \t]*#{2,4}[ \t]*([^#\s].*?)[ \t]*#*[ \t]*$/gm, "\n## $1\n");
}

const BULLET = /^[-•]\s+/;
const NUMBER = /^\d{1,2}[.)]\s+/;
const ROW = /^\|.*\|$/;
const RULE = /^\|(\s*:?-{2,}:?\s*\|)+$/;

const cells = (line: string) => line.slice(1, -1).split("|").map((cell) => cell.trim());

/** "What to look for:" typed right above its list is a paragraph and then a list. */
function splitLead(raw: string): string[] {
  const lines = raw.split(/\r?\n/);
  const at = lines.findIndex((line) => BULLET.test(line.trim()) || NUMBER.test(line.trim()));
  if (at <= 0 || !lines.slice(at).every((line) => !line.trim() || BULLET.test(line.trim()) || NUMBER.test(line.trim()))) return [raw];
  return [lines.slice(0, at).join("\n"), lines.slice(at).join("\n")];
}

function blockOf(raw: string): ArticleBlock {
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length > 0 && lines.every((line) => BULLET.test(line))) return { kind: "list", ordered: false, items: lines.map((line) => line.replace(BULLET, "")) };
  if (lines.length > 0 && lines.every((line) => NUMBER.test(line))) return { kind: "list", ordered: true, items: lines.map((line) => line.replace(NUMBER, "")) };
  if (lines.length > 2 && lines.every((line) => ROW.test(line)) && RULE.test(lines[1])) {
    const head = cells(lines[0]);
    const rows = lines.slice(2).map(cells);
    if (rows.every((row) => row.length === head.length)) return { kind: "table", head, rows };
  }
  return { kind: "p", text: raw };
}

/** Paragraphs to blocks. List items typed with an empty line between them still make one list. */
export function articleBlocks(paragraphs: readonly string[]): ArticleBlock[] {
  const out: ArticleBlock[] = [];
  for (const raw of paragraphs.flatMap(splitLead)) {
    const block = blockOf(raw);
    const last = out.at(-1);
    if (block.kind === "list" && last?.kind === "list" && last.ordered === block.ordered) last.items.push(...block.items);
    else out.push(block);
  }
  return out;
}
