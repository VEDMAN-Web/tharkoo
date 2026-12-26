/** H27.1: "Keep reading" under a guide. The closest guides by subject, plus the next one in the list, so every guide is linked from another. */

export type GuideRef = { slug: string; title: string; category?: string };

const COMMON = new Set(["the", "and", "for", "with", "how", "what", "when", "your", "you", "are", "can", "this", "that", "from", "into", "before", "after", "tharkoo", "india", "guide", "tips", "new", "people", "best"]);

function words(guide: GuideRef): Set<string> {
  return new Set(`${guide.title} ${guide.slug.replace(/-/g, " ")}`.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !COMMON.has(word)));
}

export function relatedGuides(slug: string, all: readonly GuideRef[], limit = 4): GuideRef[] {
  const at = all.findIndex((guide) => guide.slug === slug);
  if (at < 0 || all.length < 2) return [];
  const mine = words(all[at]);
  const next = all[(at + 1) % all.length];
  const scored = all
    .map((guide, index) => {
      const shared = [...words(guide)].filter((word) => mine.has(word)).length;
      const sameCategory = guide.category && guide.category === all[at].category ? 0.5 : 0;
      return { guide, index, score: shared + sameCategory };
    })
    .filter((row) => row.guide.slug !== slug && row.guide.slug !== next.slug && row.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit - 1)
    .map((row) => row.guide);
  return [...scored, next];
}
