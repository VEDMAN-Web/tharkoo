import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ArticleText } from "@/components/new/ArticleText";
import { bodyParagraphs, toSections } from "@/components/new/legal-copy";
import { articleBlocks, plainText, tidyHeadings } from "@/lib/content/article-blocks";
import { relatedGuides } from "@/lib/content/related-guides";
import { blogDescription } from "@/lib/seo/home-blog";
import { articleFaq } from "@/lib/seo/schema";

/** H27.1: guides can hold lists, tables and links to sources, and every guide is linked from another one. */

const html = (paragraphs: string[]) => renderToStaticMarkup(createElement(ArticleText, { paragraphs }));

describe("article text", () => {
  it("makes one list of items typed on their own lines or with empty lines between", () => {
    expect(articleBlocks(["1. One\n2. Two", "3. Three", "After"])).toEqual([{ kind: "list", ordered: true, items: ["One", "Two", "Three"] }, { kind: "p", text: "After" }]);
    expect(html(["- Tea\n- Coffee"])).toBe("<ul><li>Tea</li><li>Coffee</li></ul>");
  });
  it("draws a table only when every row has the same number of cells", () => {
    const table = "| Number | For |\n| --- | --- |\n| 1512 | Railway police |";
    expect(html([table])).toContain('<th scope="row">1512</th><td>Railway police</td>');
    expect(articleBlocks([`${table}\n| odd |`])[0].kind).toBe("p");
  });
  it("links to site pages and https sources, and never to anything else or to markup", () => {
    expect(html(["See [safety](/safety/) and [RailMadad](https://railmadad.indianrailways.gov.in/)."])).toContain('<a href="https://railmadad.indianrailways.gov.in/" target="_blank" rel="noopener">RailMadad</a>');
    for (const bad of ["[x](javascript:alert(1))", "[x](http://a.test/)", '[x](https://a.test/"onclick=1)', "<b>x</b>"]) expect(html([bad]), bad).not.toMatch(/<a |<b>/);
  });
  it("keeps link addresses, tables and bullets out of descriptions and structured data", () => {
    const body = "Call [1512](https://mumbairlypolice.gov.in/) first.\n\n| a | b |\n| --- | --- |\n| c | d |\n\n## Which number?\n\n- Call [139](/help/).\n\n| a | b |";
    expect(plainText("[139](/help/)")).toBe("139");
    expect(blogDescription(body)).toBe("Call 1512 first. Call 139.");
    expect(JSON.stringify(articleFaq(body))).not.toMatch(/https?:\/\/mumbai|\| a/);
  });
});

describe("headings typed by hand", () => {
  const body = "Intro text here.\n##Check the room##\nLook for:\n• Clean towels\n• Fresh linen\n\n### What does it cost?\n\nAsk first.";
  it("shows ##Title## as a heading, with the text under it", () => {
    const sections = toSections(bodyParagraphs(body), "x");
    expect(sections.map((part) => part.heading)).toEqual([undefined, "Check the room", "What does it cost?"]);
    expect(articleBlocks(sections[1].paragraphs)).toEqual([{ kind: "p", text: "Look for:" }, { kind: "list", ordered: false, items: ["Clean towels", "Fresh linen"] }]);
    expect(JSON.stringify(sections)).not.toContain("#");
  });
  it("keeps them out of the description and finds the question for structured data", () => {
    expect(blogDescription(body)).toBe("Intro text here. Look for: Clean towels Fresh linen Ask first.");
    expect(JSON.stringify(articleFaq(body))).toContain("What does it cost?");
  });
  it("leaves a # inside a sentence alone", () => {
    expect(tidyHeadings("We are #1 in C## today")).toBe("We are #1 in C## today");
  });
});

describe("keep reading", () => {
  const all = [
    { slug: "how-to-make-friends-in-pune", title: "How to make friends in Pune" },
    { slug: "types-of-massage", title: "Types of massage" },
    { slug: "weekend-trips-from-pune", title: "Weekend trips from Pune" },
    { slug: "first-date-ideas", title: "First date ideas" },
  ];
  it("puts the closest guide first and never links a guide to itself or twice", () => {
    const picks = relatedGuides("how-to-make-friends-in-pune", all).map((guide) => guide.slug);
    expect(picks[0]).toBe("weekend-trips-from-pune");
    expect(new Set(picks).size).toBe(picks.length);
    expect(picks).not.toContain("how-to-make-friends-in-pune");
  });
  it("links every guide from at least one other guide", () => {
    const linked = new Set(all.flatMap((guide) => relatedGuides(guide.slug, all).map((row) => row.slug)));
    expect([...linked].sort()).toEqual(all.map((guide) => guide.slug).sort());
  });
  it("shows nothing for an unknown guide or a single one", () => {
    expect(relatedGuides("nope", all)).toEqual([]);
    expect(relatedGuides("types-of-massage", [all[1]])).toEqual([]);
  });
});
