/**
 * H26.1: the first gate of "blog drafts from ads". It decides from the words of an ad whether a blog draft may be made from it.
 * It fails closed: one doubtful signal is enough to leave the ad out, and so is text it cannot read. Leaving out a good ad costs
 * nothing (a person can still write that post), and everything that passes is still read by a person before it goes live.
 */

/** Kinds of category an ad may come from. People listings, and a category without a kind, never make a draft. */
export const STORY_KINDS: ReadonlySet<string> = new Set(["goods", "property", "vehicle", "job", "service"]);

/** Personals sections on this site whose kind was set by hand, so the kind alone is not relied on. */
export const NEVER_SLUGS: ReadonlySet<string> = new Set(["transgender", "male-calling"]);

/** Lower case plain letters: fancy lettering becomes normal letters, accents, symbols and invisible characters go. */
export function plainWords(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/\p{M}|\p{Cf}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** What gives away a personal meeting rather than a business: how it is paid, where it happens, who is described, and the tone. */
const SIGNALS: readonly RegExp[] = [
  /\b(no|without|zero) advance\b|\badvance payment\b|\bhand (to hand )?cash\b|\bcash (on|in) (hand|delivery|payment)\b|\bonly cash\b|\bcash payment\b|\bdirect(ly)? (pay|cash)|\bpay(ment)? after\b|\blow price\b|\bcounter\b/,
  /\b(in|out) ?call|\bincl+\b|\boutc+l*\b|\b(with|own|safe) place\b|\bhotels?\b|\breal meet|\bcam\b|\bvideo call|\broom service\b|\bdoorstep\b|\bb ?(2|to) ?b\b|\bbody to body\b/,
  /\bcompanion|\bgentlem[ae]n|\bgirls?\b|\bboys?\b|\bbhabhi|\baunt(y|ie)|\bhousewi[fv]e|\blad(y|ies)\b|\bfemales?\b|\bmales?\b|\bversatile\b|\bdominant\b|\bbf\b|\bgf\b|girlfriend|\bcouples?\b|\btrans|\bts\b|\bmodels?\b|\bhunk|\bhandsome|\bbeautiful\b|\bgood looking\b|\bmy (name|self)\b|\bmyself\b|\bi am\b|\bbab(y|e|es)\b|\byoung|\bteen|\bcollegian/,
  /\b(1[89]|[2-4]\d) ?(yrs?|years?)\b( old)?/,
  /\bdiscreet|\bhigh profile\b|\bvip\b(?! (road|circle))|\bunlimited\b|\bsatisf|\bsensual|\bnaughty|\bhot\b|\bfun\b|\bdesires?\b|\bpleasure|\bsecret|\bno strings\b|\b(full|all) services?\b|\b24 ?(x|hours?|7)|\bany ?time\b|x{2,}|\badults?\b|\bspecial (service|massage)|\bhappy ending|\bshots?\b|\bfull n/,
  // Prices by the hour or the night, one after another.
  /\b[1-3] ?(hours?|hrs?)\b.*\b[2-9] ?(hours?|hrs?|nights?)\b|\bfull night\b|\bper night\b/,
];

/** Letters spelled out one by one ("a b c d") are a way around a word check. */
const SPELLED_OUT = /(?:^|\s)(?:\p{L}\s){3,}\p{L}(?=\s|$)/u;

/** A phone number in the title is also in the address of the ad, so the post would carry it. */
const PHONE = /(?:\d ?){8,}/;

const MIN_LETTERS = 80;
const LATIN_SHARE = 0.9;

export type StoryAd = { title: string; description: string; categoryKind: string; categorySlug: string };

/** Null when a draft may be made, else a short reason. */
export function whyNotStory(ad: StoryAd): string | null {
  if (!STORY_KINDS.has(ad.categoryKind) || NEVER_SLUGS.has(ad.categorySlug)) return "category";
  if (PHONE.test(plainWords(ad.title))) return "phone in title";
  const text = plainWords(`${ad.title} ${ad.description}`);
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  if (letters < MIN_LETTERS) return "too short";
  if ((text.match(/[a-z]/g)?.length ?? 0) < letters * LATIN_SHARE) return "cannot be read";
  if (SPELLED_OUT.test(text)) return "spelled out";
  return SIGNALS.some((signal) => signal.test(text)) ? "wording" : null;
}
