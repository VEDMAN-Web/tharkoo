import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MaintenancePopup } from "@/components/MaintenancePopup";
import { TEXT_DEFAULTS } from "@/lib/ui/text";
import { EMERGENCY_KEYS, EMERGENCY_LABELS } from "@/server/settings/emergency-labels";

describe("maintenance pop-up (H28.1)", () => {
  it("shows the logo and the owner's words, with no way to close it", () => {
    const html = renderToStaticMarkup(createElement(MaintenancePopup, { title: TEXT_DEFAULTS["chrome.maintenance.title"], body: TEXT_DEFAULTS["chrome.maintenance.body"], logo: "/brand/logo-horizontal.png", siteName: "Tharkoo" }));
    expect(html).toContain("Website under maintenance");
    expect(html).toContain("Good updates are coming. You can use the website again after 24 hours.");
    expect(html).toContain('role="dialog"');
    expect(html).not.toMatch(/<button|<a |<h1/);
  });

  it("is an emergency switch, off unless it is turned on, and never covers the admin", () => {
    expect(EMERGENCY_KEYS).toContain("maintenance");
    expect(EMERGENCY_LABELS.maintenance.confirm).toContain("until you turn this off");
    expect(readFileSync("src/components/SiteShell.tsx", "utf8")).toContain("site.emergency?.maintenance === true");
    const chrome = readFileSync("src/components/PathChrome.tsx", "utf8");
    expect(chrome.indexOf('path.startsWith("/admin")')).toBeLessThan(chrome.indexOf("<MaintenancePopup"));
  });
});
