const NUMBERED = "(?:第\\s*[^\\s《〈]{1,8}\\s*[章回節节卷部篇話话幕集][\\s：:]*)?";
const MARKED = new RegExp(`^(${NUMBERED})(?:《([^《》]+)》|〈([^〈〉]+)〉)$`, "su");
/** Fewer marked titles than this may each name a work. */
const MARKED_MIN = 3;

/** The space that sets a title off from a number its opening mark stood right after. */
const gapAfter = (before: string): string => (/\S$/u.test(before) ? "\u3000" : "");

/** A chapter title without the 《》 or 〈〉 around the whole of it, a number before them aside; others as they are. */
export const withoutTitleMarks = (title: string): string =>
  title.trim().replace(MARKED, (_, number: string, double?: string, single?: string) => number + gapAfter(number) + (double ?? single)!.trim());

/** The chapter titles that stand in 《》 or 〈〉, none unless most of the book's do. */
export function markedTitles(titles: string[]): string[] {
  const marked = titles.filter((title) => MARKED.test(title.trim()));
  return marked.length >= MARKED_MIN && marked.length * 2 > titles.length ? marked : [];
}

/** The same for a title's markup, whose tags and readings stay as they are. */
export function stripTitleMarks(html: string): string {
  // Tags and readings fall at the odd places.
  const parts = html.split(/(<rt>.*?<\/rt>|<[^>]*>)/s);
  const isText = (part: string, i: number, mark: RegExp): boolean => i % 2 === 0 && mark.test(part);
  const first = parts.findIndex((part, i) => isText(part, i, /[《〈]/));
  if (first >= 0) {
    const before = parts.slice(0, first).filter((_, i) => i % 2 === 0).join("");
    parts[first] = parts[first]!.replace(/^([^《〈]*)[《〈]\s*/, (_, text: string) => text + gapAfter(before + text));
  }
  const last = parts.map((part, i) => isText(part, i, /[》〉]/)).lastIndexOf(true);
  if (last >= 0) parts[last] = parts[last]!.replace(/\s*[》〉](?!.*[》〉])/s, "");
  return parts.join("");
}
