import { hasFolio, withoutFolio } from "./headings.js";
import type { Named } from "./imprint.js";
import { lettersOf } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import type { Setting } from "./setting.js";
import { textOf } from "./stories.js";

type Book = Pick<IdmlBook, "print" | "match" | "layout" | "usual" | "isVertical">;

/** A page with more letters than this is no title page. */
export const TITLE_PAGE_LETTERS = 200;
/** What is no larger to the text than this is as large as it. */
const LARGER = 1.15;
/** The least and the most that the title is to the text, as a title of the first level, and what else is large there, as one of the second. */
const SIZES = { title: [1.2, 1.8], other: [1.1, 1.5] } as const;
/** A name of a few letters may have one or two in another form, as 貓 for 猫. */
const SAME_LETTERS = 0.8;
const NAME_LETTERS = 5;
/** The space on either side of a line in the middle differs by less than this many of its letters. */
const OFF = 1.5;

/** The name of a book without its subtitle, which may stand apart from it. */
export const mainTitle = (title: string): string => title.split(/——|──|――|[：:｜|]/)[0]!;

/** The titles that are the book's own, with its subtitle, on a title page before the first of its chapters. One that the printed contents may have is a chapter, and so is one with no other title after it. */
export function bookTitlesIn({ paragraphs, contents }: Pick<IdmlBook, "paragraphs" | "contents">, levels: number[], named: Named, typed = ""): number[] {
  const own = new Set([typed, mainTitle(typed), named.title, named.fullTitle].map((name) => lettersOf(name ?? "")).filter((name) => name.length > 1));
  const under = lettersOf(named.subtitle ?? "");
  const lines = [...contents].flatMap((at) => textOf(paragraphs[at]!).split("\n").map((line) => ({ line, story: paragraphs[at]!.story })));
  // The book's name may stand by its contents to adorn them, apart from the text that has the page numbers.
  const numbered = new Set(lines.flatMap(({ line, story }) => (hasFolio(line) && lettersOf(withoutFolio(line)) ? [story] : [])));
  const listed = lines.flatMap(({ line, story }) => (!numbered.size || numbered.has(story) ? [lettersOf(withoutFolio(line))] : []));
  // An entry may have its number before the title, or the author after it.
  const isListed = (letters: string): boolean => listed.some((entry) => entry.startsWith(letters) || entry.endsWith(letters));
  const out: number[] = [];
  for (const [at, level] of levels.entries()) {
    if (!level) continue;
    const letters = lettersOf(textOf(paragraphs[at]!));
    const { page } = paragraphs[at]!;
    const isUnder = under.length > 1 && letters === under && out.some((one) => paragraphs[one]!.page === page);
    if ((!own.has(letters) && !isUnder) || isListed(letters) || lettersOf(paragraphs.filter((para) => para.page === page).map(textOf).join("")).length > TITLE_PAGE_LETTERS) return out;
    out.push(at);
  }
  return [];
}

/** Where the middle of each printed line of a paragraph is across the page. */
function middlesOf({ place, inlines, size }: BookPara, { print }: Book): number[] {
  if (!place || !size) return [];
  const { x, y } = print[place.page]!;
  const end = Math.min(x.length, place.at + lettersOf(textOf({ inlines })).length);
  const out: number[] = [];
  let from = place.at;
  for (let i = from + 1; i <= end; i += 1) {
    if (i < end && Math.abs(y[i]! - y[i - 1]!) <= size / 2) continue;
    out.push((x[from]! + x[i - 1]! + size) / 2);
    from = i;
  }
  return out;
}

/** Gives the lines of the title pages, among the paragraphs before the first chapter, their size to the text in print and their place in the middle. */
export function setTitlePages(book: Book, front: BookPara[], bookTitle: string, settings: ReadonlyMap<BookPara, Setting>): void {
  const name = lettersOf(mainTitle(bookTitle));
  if (name.length < 2) return;
  const isNamed = (text: string): boolean => text.includes(name) || (name.length >= NAME_LETTERS && [...name].filter((letter) => text.includes(letter)).length >= SAME_LETTERS * name.length);
  for (const page of new Set(front.map((para) => para.page))) {
    const own = front.filter((para) => para.page === page && settings.has(para));
    const said = own.map((para) => lettersOf(textOf(para)));
    if (!isNamed(said.join("")) || said.join("").length > TITLE_PAGE_LETTERS) continue;
    const largest = Math.max(...own.map(({ size }) => size ?? 0));
    const middle = book.layout.pages[page]!.width / 2;
    own.forEach((para, i) => {
      const { classes } = settings.get(para)!;
      const size = (para.size ?? 0) / book.usual.size;
      if (size >= LARGER && said[i]) {
        const [least, most] = SIZES[name.includes(said[i]!) || para.size === largest ? "title" : "other"];
        classes.push(`font-1em${Math.round(Math.min(most, Math.max(least, size)) * 10) - 10}0`);
      }
      const middles = middlesOf(para, book);
      if (book.isVertical || para.align || !middles.length || middles.some((at) => Math.abs(at - middle) * 2 >= OFF * para.size!)) return;
      // What is in the middle is set in from neither side.
      const others = classes.filter((one) => !/^(?:h-)?indent-|^m-(?:left|right)-|^align-/.test(one));
      classes.splice(0, classes.length, "align-center", ...others);
    });
  }
}
