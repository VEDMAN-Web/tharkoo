import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * H27.2: the page-number strip and the credit packs both used the class "tkp". Styles from a page stay loaded when a person moves on,
 * so after a category page the Buy credits page was squeezed into thin columns. A plain class gets its layout from one style file only.
 */
const KNOWN = ["tkc-actions", "tkn-flag"];

function cssFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(file);
    return entry.name.endsWith(".css") && !entry.name.endsWith(".module.css") ? [file] : [];
  });
}

function classesWithDisplay(css: string): Set<string> {
  const names = new Set<string>();
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@(?:media|supports|container|layer)[^{;]*\{/g, "");
  for (const [, selectors, body] of flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/(?:^|[;\s])display\s*:/.test(body)) continue;
    for (const selector of selectors.split(",")) {
      const name = selector.trim().match(/^\.([\w-]+)$/)?.[1];
      if (name) names.add(name);
    }
  }
  return names;
}

describe("style names", () => {
  it("no plain class gets its layout from two style files", () => {
    const owners = new Map<string, string[]>();
    for (const file of cssFiles("src")) for (const name of classesWithDisplay(fs.readFileSync(file, "utf8"))) owners.set(name, [...(owners.get(name) ?? []), file]);
    const shared = [...owners].filter(([, files]) => files.length > 1).map(([name]) => name).sort();
    expect(shared).toEqual(KNOWN);
  });

  it("the page-number strip does not style the credit packs", () => {
    const pager = fs.readFileSync("src/components/new/listing-pager.css", "utf8");
    expect(pager).not.toMatch(/\.tkp(?![a-z])/);
    expect(fs.readFileSync("src/components/new/ListingPager.tsx", "utf8")).not.toMatch(/\btkp(?![a-z])/);
  });
});
