import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AD_PHOTO_PLACEHOLDER, PHOTO_FALLBACK_SCRIPT } from "@/lib/ui/photo-fallback";

type Handler = (event: unknown) => void;

function run(pathname: string) {
  const on: Record<string, Handler> = {};
  new Function("document", "location", PHOTO_FALLBACK_SCRIPT)({ addEventListener: (name: string, handler: Handler) => (on[name] = handler) }, { pathname });
  return on;
}
function img(src: string) {
  const marks = new Set<string>(["srcset"]);
  return { tagName: "IMG", src, currentSrc: src, style: {} as Record<string, string>, marks, setAttribute: (m: string) => marks.add(m), removeAttribute: (m: string) => marks.delete(m), hasAttribute: (m: string) => marks.has(m) };
}
const fail = (on: Record<string, Handler>, target: unknown) => on.error?.({ target, stopImmediatePropagation() {} });

describe("H28.2: a photo that does not load shows the Tharkoo picture", () => {
  it("the picture exists", () => expect(existsSync(`public${AD_PHOTO_PLACEHOLDER}`)).toBe(true));

  it("swaps ad photos, also through the image resizer, and drops the srcset", () => {
    const on = run("/");
    for (const src of ["https://res.cloudinary.com/x/image/upload/c_limit/tharkoo/listings/abc", "/uploads/a.jpg", "/_next/image?url=https%3A%2F%2Fres.cloudinary.com%2Fx%2Ftharkoo%2Flistings%2Fabc&w=96"]) {
      const photo = img(src);
      fail(on, photo);
      expect(photo.src).toBe(AD_PHOTO_PLACEHOLDER);
      expect(photo.marks.has("srcset")).toBe(false);
    }
  });

  it("leaves other pictures and the admin alone", () => {
    const avatar = img("https://res.cloudinary.com/x/avatars/a");
    fail(run("/"), avatar);
    expect(avatar.src).toContain("avatars");
    expect(run("/admin/moderation/").error).toBeUndefined();
  });

  it("gives a video that fails the picture as its poster", () => {
    const video = { tagName: "VIDEO", poster: "" };
    fail(run("/"), { tagName: "SOURCE", parentNode: video });
    expect(video.poster).toBe(AD_PHOTO_PLACEHOLDER);
  });
});
