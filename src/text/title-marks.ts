const NUMBERED = "(?:第[^\\s《〈]{1,8}[章回節节卷部篇話话幕集][\\s：:]*)?";
const MARKED = new RegExp(`^(${NUMBERED})(?:《([^《》]+)》|〈([^〈〉]+)〉)$`, "su");
/** Fewer marked titles than this may each name a work. */
const MARKED_MIN = 3;

/** A chapter title without the 《》 or 〈〉 around the whole of it, a number before them aside; others as they are. */
export const withoutTitleMarks = (title: string): string =>
  title.trim().replace(MARKED, (_, number: string, double?: string, single?: string) => number + (double ?? single)!.trim());

/** The chapter titles that stand in 《》 or 〈〉, none unless most of the book's do. */
export function markedTitles(titles: string[]): string[] {
  const marked = titles.filter((title) => MARKED.test(title.trim()));
  return marked.length >= MARKED_MIN && marked.length * 2 > titles.length ? marked : [];
}
