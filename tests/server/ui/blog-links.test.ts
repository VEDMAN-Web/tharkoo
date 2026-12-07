import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { safeMarkdownHref, withLinks } from "@/components/new/LegalView";

function html(paragraph: string): string {
  return renderToStaticMarkup(createElement("p", null, withLinks(paragraph)));
}

describe("safeMarkdownHref", () => {
  it("allows http, https, site paths, relative paths and anchors", () => {
    expect(safeMarkdownHref("http://example.com/a")).toBe("http://example.com/a");
    expect(safeMarkdownHref("https://example.com/a")).toBe("https://example.com/a");
    expect(safeMarkdownHref("/cities/mumbai/")).toBe("/cities/mumbai/");
    expect(safeMarkdownHref("./guide")).toBe("./guide");
    expect(safeMarkdownHref("../guide")).toBe("../guide");
    expect(safeMarkdownHref("#anchor")).toBe("#anchor");
  });

  it("drops javascript, data, vbscript and other schemes, including odd case or whitespace", () => {
    expect(safeMarkdownHref("javascript:alert(1)")).toBe("");
    expect(safeMarkdownHref("JaVaScRiPt:alert(1)")).toBe("");
    expect(safeMarkdownHref(" java\tscript:alert(1)")).toBe("");
    expect(safeMarkdownHref("data:text/html,x")).toBe("");
    expect(safeMarkdownHref("vbscript:msgbox(1)")).toBe("");
    expect(safeMarkdownHref("mailto:a@b.com")).toBe("");
    expect(safeMarkdownHref("//evil.example/")).toBe("");
  });
});

describe("withLinks", () => {
  it("renders http, https, relative and anchor links, and marks external ones", () => {
    const out = html("See [a](http://example.com/a) [b](https://example.com/b) [c](/cities/) [d](./x) [e](../y) [f](#top).");
    expect(out).toContain('href="http://example.com/a"');
    expect(out).toContain('href="https://example.com/b"');
    expect(out).toMatch(/href="\/cities\/?"/);
    expect(out).toContain('href="./x"');
    expect(out).toContain('href="../y"');
    expect(out).toContain('href="#top"');
    expect(out).toMatch(/href="https:\/\/example.com\/b"[^>]*rel="noopener noreferrer"/);
    expect(out).toMatch(/href="https:\/\/example.com\/b"[^>]*target="_blank"/);
    expect(out).toMatch(/href="http:\/\/example.com\/a"[^>]*rel="noopener noreferrer"/);
    expect(out).not.toMatch(/href="\/cities\/?"[^>]*target="_blank"/);
  });

  it("renders a dropped javascript, data or odd-case link as escaped plain text", () => {
    const out = html("A [bad](javascript:alert(1)) [also](JaVaScRiPt:alert(1)) [file](data:text/html,x) here.");
    expect(out).not.toMatch(/<a\b/i);
    expect(out).not.toMatch(/href\s*=/i);
    expect(out).toContain("[bad](javascript:alert(1))");
    expect(out).toContain("[also](JaVaScRiPt:alert(1))");
    expect(out).toContain("[file](data:text/html,x)");
  });

  it("escapes script tags in the link text and keeps nested brackets working", () => {
    const script = html('Go [<script>alert(1)</script>](https://example.com/safe).');
    expect(script).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(script).not.toMatch(/<script/i);
    expect(script).toContain('href="https://example.com/safe"');

    const nested = html("See the [outer [guide](/cities/mumbai/)] today.");
    expect(nested).toContain("See the [outer ");
    expect(nested).toMatch(/href="\/cities\/mumbai\/?"/);
    expect(nested).toContain(">guide</a>] today.");
    expect(nested).not.toContain(">outer");
  });
});
