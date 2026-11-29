import { describe, expect, it } from "vitest";
import { adByline } from "@/lib/ad-byline";

describe("H22.6 name and age at the top of an ad", () => {
  it("joins the name and the age", () => {
    expect(adByline("Asha", 26)).toBe("Asha, 26");
    expect(adByline("  Asha ", "26")).toBe("Asha, 26");
  });
  it("shows only what the ad has", () => {
    expect(adByline("Asha", undefined)).toBe("Asha");
    expect(adByline("", 26)).toBe("26");
    expect(adByline(null, null)).toBe("");
    expect(adByline("Asha", "abc")).toBe("Asha");
  });
});
