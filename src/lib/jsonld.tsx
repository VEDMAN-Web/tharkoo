import { breadcrumbList, type Crumb } from "@/lib/seo/schema";

/** H25.11: JSON for a script tag. An ad title such as "</script>" must never close the tag, so < > & and the two line separators are written as escapes. */
export function jsonForScript(data: unknown): string {
  return JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

export function JsonLd({ data }: { data: Record<string, unknown> | Record<string, unknown>[] }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript(data) }} />;
}

export function breadcrumbJsonLd(items: Crumb[]) {
  return breadcrumbList(items);
}
