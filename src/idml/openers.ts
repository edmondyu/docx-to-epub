import type { PdfSource, Raster } from "../tables/pdf.js";
import type { BookMeta, ImageProcessor, ImageRef, ReportItem } from "../types.js";
import { cropped, cutter, inkOf, pictureFile, picturesOn, scaled, withoutText } from "./capture.js";
import { drawnOpener } from "./drawn-titles.js";
import { isNumber } from "./headings.js";
import { around, clipped, grown, overlap, shifted } from "./layout.js";
import { append, middleOf, pagesOf } from "./lists.js";
import { originsOf, type Origin } from "./origins.js";
import type { Plate } from "./plates.js";
import { letterBox, lettersOf, ownersOf, reachIn, repeatedWords, type PrintedPage } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import { remembered } from "./remember.js";
import { notesOf, textOf } from "./stories.js";
import { mainTitle } from "./title-page.js";
import { isChinese } from "../text/language.js";
import type { Box } from "./types.js";

/** A page designed as a whole around its title, which goes into the book as a picture of it. */
export interface Opener {
  image: ImageRef;
  /** The page of its title in the InDesign file, counted from 0, and the other of a spread that is one with it. */
  pages: number[];
  /** The page of the PDF, counted from 1, and what of it the picture shows. */
  number: number;
  box: Box;
  /** The paragraphs that are its title, which stay in the book unseen. */
  titles: number[];
  /** The other paragraphs drawn in it, which leave the running text for its alternative text. */
  words: number[];
  /** What the files placed on it say. */
  loose: string;
  /** Whether it is all its page of the PDF has, which may have two. */
  isAlone: boolean;
}

export interface Openers {
  openers: Opener[];
  report: ReportItem[];
}

/** Beside its title, a page has a line or two at most, as an epigraph is. */
const OTHER_LETTERS = 80;
const OTHER_SENTENCES = 2;
/** Outside its pattern it may have more, where others of its level are as they should be. */
const APART_LETTERS = 200;
const APART_LEAST = 3;
/** Those of one level are all kept as they are designed where so many of them can be, and none of them else. */
const MOST = 0.8;
/** Pixels to the point are enough to tell what is on a page. */
const SCALE = 1;
/** No channel of paper is under this, be it cream or a faint grey. */
const PAPER = 232;
/** Of the letters of a title, this share on a colour tells that it stands on a ground. */
const ON_GROUND = 0.6;
/** The page is looked at in squares this wide, in points, and an illustration takes this share of them, which lines and small signs do not. */
const SQUARE = 8;
const DRAWN = 0.04;
/** A phone is about this wide, in the points of its screen, where a title of fewer cannot be read. */
const PHONE = 360;
const LEGIBLE = 10;
/** The paper left around what is on a white page, in points. */
const MARGIN = 6;
/** The space left around a pattern cut out of its page, in points. */
const EDGED = 2;
/** What comes this near to every edge takes the whole page, in points. */
const BLEEDS = 4;
/** Such a page is cut this much within its trim, where a crop mark or the end of its ground may show. */
export const CUT = 1.5;

/** The paragraphs with words on a page. */
export const wordsOn = (paragraphs: BookPara[], page: number): number[] => paragraphs.flatMap((para, index) => (para.page === page && !para.isPicture && textOf(para).trim() ? [index] : []));
/** What a paragraph says, as the caption of its page has it. */
export const onOneLine = (para: BookPara): string => textOf(para).replace(/\s+/g, " ").trim();
/** So far within the edge of a page, in pixels, its ground is told, which is of one colour when nearly all of it differs no more than this. */
const EDGE = 4;
const ALIKE = 12;
const ONE_GROUND = 0.9;
/** Letters this near, in points, are printed one over the other. */
const SAME_PLACE = 2;
/** Print differs from its page without text by this much where a letter is. */
const SEEN = 40;

type Doubt = "unfound" | "small" | "levels" | "odd" | "text" | "set";
const DOUBT: Record<Doubt, string> = {
  unfound: "未能在印刷頁確認標題的位置",
  small: "縮至手機闊度後，標題太小",
  levels: "同一頁有不同級別的標題",
  odd: "同級的其他章首頁多數不能保留整頁設計",
  text: "未能分開頁上的文字和圖",
  set: "標題旁邊有每頁相同的大字，沒有放入",
};

/** Where the letters of a page are that has a few words and no more. */
interface Sparse {
  /** Those of each paragraph, none for one not found there. */
  spots: Map<number, number[]>;
  /** Those of the folio and the running head. */
  heads: number[];
  /** Those of the files placed on it. */
  loose: number[];
}

/** A page with a title and next to nothing else. */
interface Bare extends Sparse {
  page: number;
  titles: number[];
  words: number[];
  /** Whether it has more beside its title than an epigraph. */
  isLong: boolean;
}

/** What such a page looks like in print. */
interface Look {
  /** Whether its title stands on a ground, or beside an illustration. */
  isDesign: boolean;
  box: Box;
  /** The pages of the InDesign file it takes. */
  pages: number[];
  isAlone: boolean;
  doubt: Doubt | null;
}

const isDark = ({ data }: Raster, i: number): boolean => Math.min(data[i]!, data[i + 1]!, data[i + 2]!) < PAPER;

/** The page a title is on. One too short to be looked for is taken to be on that of the text after it, but may have a page before for itself. */
function pageOfTitle({ paragraphs, print, match }: IdmlBook, index: number): number {
  const { page, place, inlines } = paragraphs[index]!;
  const own = lettersOf(textOf({ inlines }));
  if (place || !own) return page;
  const from = index ? paragraphs[index - 1]!.page + 1 : 0;
  const alone = Array.from({ length: Math.max(0, page - from) }, (_, i) => from + i).filter((at) => {
    const letters = print[at + match.offset]?.letters;
    return letters && letters.replaceAll(own, "") === "";
  });
  return alone.length === 1 ? alone[0]! : page;
}

/** The pages that have a title and at most a line or two with it, none of which goes on over the page. */
function barePages(book: IdmlBook, levels: number[], bookTitle: string): Bare[] {
  const { paragraphs, print, match } = book;
  const title = lettersOf(bookTitle);
  const ownedOn = ownedIn(book);
  const on = new Map<number, number[]>();
  paragraphs.forEach((para, index) => {
    if (!para.isPicture && textOf(para).trim()) append(on, levels[index]! > 0 ? pageOfTitle(book, index) : para.page, index);
  });
  return [...on].flatMap(([page, all]): Bare[] => {
    const titles = all.filter((index) => levels[index]! > 0);
    const words = all.filter((index) => levels[index] === 0);
    const at = page + match.offset;
    if (!titles.length || !print[at] || lettersOf(titles.map((index) => textOf(paragraphs[index]!)).join("")) === title) return [];
    const other = words.map((index) => textOf(paragraphs[index]!)).join("\n");
    const { length } = lettersOf(other);
    if (length > APART_LETTERS) return [];
    const isLong = length > OTHER_LETTERS || (other.match(/[。！？!?]+/g)?.length ?? 0) > OTHER_SENTENCES;
    const sparse = sparseOn(book, at, all, ownedOn);
    return sparse ? [{ page, titles, words, isLong, ...sparse }] : [];
  });
}

/** Which letters of a page are of which paragraphs, looked for through the book once and only when asked. */
function ownedIn({ paragraphs, print }: IdmlBook): (at: number) => ReadonlyMap<number, number> | undefined {
  let owners: ReturnType<typeof ownersOf> | undefined;
  return (at) => (owners ??= ownersOf(paragraphs, print)).get(at);
}

/** Where the letters of a page are if it has no running text beside its paragraphs, and none of these is to stay text or goes on over the page. */
function sparseOn(book: IdmlBook, at: number, all: number[], ownedOn: ReturnType<typeof ownedIn>, isTitlePage = false): Sparse | null {
  const { paragraphs, contents } = book;
  if (all.some((index) => contents.has(index) || paragraphs[index]!.table !== null || (paragraphs[index]!.isCaption && !isTitlePage) || notesOf(paragraphs[index]!).length)) return null;
  const owned = ownedOn(at);
  const spots = spotsOn(book, at, all, owned);
  if (all.some((index) => paragraphs[index]!.place && spots.get(index)!.length !== lettersOf(textOf(paragraphs[index]!)).length)) return null;
  const known = new Set([...spots.values()].flat());
  const rest = [...originsOf(book, at, owned)].filter(([i]) => !known.has(i));
  // Text that began on an earlier page may end on this one.
  if (rest.some(([, origin]) => origin === "text")) return null;
  const of = (...origins: Origin[]): number[] => rest.flatMap(([i, own]) => (origins.includes(own) ? [i] : [])).sort((a, b) => a - b);
  return { spots, heads: of("head"), loose: of("file", "again") };
}

interface Spot { x: number; y: number }
const isSamePlace = (one: Spot, other: Spot): boolean => Math.abs(one.x - other.x) <= SAME_PLACE && Math.abs(one.y - other.y) <= SAME_PLACE;

/** Where the letters of paragraphs are on a page. One too short to be looked for through the book is found among the letters no other has, where they say it in one place, which print may do twice over. */
function spotsOn({ paragraphs, print }: IdmlBook, at: number, all: number[], owned: ReadonlyMap<number, number> | undefined): Map<number, number[]> {
  const { letters, x, y } = print[at]!;
  const run = (from: number, length: number): number[] => Array.from({ length }, (_, i) => from + i);
  return new Map(all.map((index) => {
    const para = paragraphs[index]!;
    if (para.place) return [index, para.place.page === at ? run(para.place.at, reachIn(print, para.place, para)) : []];
    const own = lettersOf(textOf(para));
    const found = own ? run(0, letters.length).filter((from) => letters.startsWith(own, from) && run(from, own.length).every((i) => !owned?.has(i))) : [];
    const isOnePlace = found.every((from) => isSamePlace({ x: x[from]!, y: y[from]! }, { x: x[found[0]!]!, y: y[found[0]!]! }));
    return [index, isOnePlace ? found.flatMap((from) => run(from, own.length)) : []];
  }));
}

/** The boxes of letters on a page, from its top left. */
function boxesAt({ x, y }: PrintedPage, spots: number[], em: number, isVertical: boolean): Box[] {
  const spread = (all: number[]): number => Math.max(...spots.map((i) => all[i]!)) - Math.min(...spots.map((i) => all[i]!));
  // A title may run down the page of a book that runs across.
  const runsDown = spots.length > 1 ? spread(y) > spread(x) : isVertical;
  return spots.map((i) => letterBox(x[i]!, y[i]!, em, runsDown));
}

/** Whether two pages side by side are on one ground, not paper, which shows along the tops and the feet of both whatever stands on it. */
function isOneGround(page: Raster, ...halves: Box[]): boolean {
  const spots = halves.flatMap(({ x0, y0, x1, y1 }) => [Math.round(y0) + EDGE, Math.round(y1) - EDGE].flatMap((y) => Array.from({ length: Math.floor(x1 - x0) - 2 * EDGE }, (_, i) => (y * page.width + Math.round(x0) + EDGE + i) * 4)));
  const first = spots[0]!;
  return spots.filter((i) => isDark(page, i) && [0, 1, 2].every((c) => Math.abs(page.data[i + c]! - page.data[first + c]!) <= ALIKE)).length >= ONE_GROUND * spots.length;
}

/** Letters that are to be seen on a page: those of a title, or of all it says. */
interface Said {
  size: number;
  /** Whether it is but the number of a chapter, which says little without its name. */
  isNumber: boolean;
  spots: number[];
  /** Whether it is known to be there as shapes. */
  isDrawn?: boolean;
}
const saidBy = ({ paragraphs }: IdmlBook, { spots }: Sparse, index: number): Said => ({ size: paragraphs[index]!.size ?? 10, isNumber: isNumber(textOf(paragraphs[index]!)), spots: spots.get(index)! });

/** Letters so many times as large as the text are set for show, as those of a running head are not. */
const SHOWN = 1.4;

/** What is printed large beside the title of a page of what the pages have in common, `repeated`, with where it is and begins. */
function shownOn({ print, match }: IdmlBook, { page, loose, heads }: Bare, repeated: string[]): (Spot & { said: string; own: number[] })[] {
  const { letters, x, y } = print[page + match.offset]!;
  // So large, it is no running head wherever it stands.
  const open = [...heads, ...loose].sort((a, b) => a - b);
  const all = open.map((i) => letters[i]!).join("");
  return repeated.flatMap((said) => {
    const from = said.length > 1 ? all.indexOf(said) : -1;
    if (from < 0) return [];
    const own = open.slice(from, from + said.length);
    return [{ said, own, x: x[own[0]!]!, y: y[own[0]!]! }];
  });
}

/** Whether nothing is drawn on a page but in some boxes, whatever the PDF tells of, as of a gradient it does not. */
async function seeIsAllOf(book: IdmlBook, pdf: PdfSource, page: number, boxes: Box[]): Promise<boolean> {
  const { number, left, top } = book.print[page + book.match.offset]!;
  const { width, height } = book.layout.pages[page]!;
  const bare = cropped(await withoutText(pdf, number, SCALE), scaled(shifted({ x0: 0, y0: 0, x1: width, y1: height }, left, top), SCALE));
  // At its edges a crop mark or the facing page may show.
  const inside = { x0: BLEEDS, y0: BLEEDS, x1: bare.width - BLEEDS, y1: bare.height - BLEEDS };
  return !inkOf(bare, inside, undefined, boxes.map((box) => scaled(grown(box, EDGED), SCALE)));
}

const alone = new WeakMap<IdmlBook, Map<string, Promise<boolean>>>();
const isAllOf = (book: IdmlBook, pdf: PdfSource, page: number, boxes: Box[]): Promise<boolean> => remembered(alone, book, JSON.stringify([page, boxes]), () => seeIsAllOf(book, pdf, page, boxes));

interface Looked {
  isKept?: boolean;
  /** What of the page is a design apart from its other words. */
  apart?: Box | null;
}

/** Looks at a page in print, without its text and, where that is a design or `isKept`, with it. */
async function lookAt(book: IdmlBook, pdf: PdfSource, page: number, said: Said[], heads: number[], { isKept, apart }: Looked): Promise<Look | null> {
  const { print, match, layout } = book;
  const printed = print[page + match.offset]!;
  const { number, left, top } = printed;
  const { width, height } = layout.pages[page]!;
  const trim = shifted({ x0: 0, y0: 0, x1: width, y1: height }, left, top);
  // Paper with nothing on it but text and lines is no design, and drawing it takes time. A plain ground is told of as a line is.
  const found = await picturesOn(book, pdf, number);
  const isLine = ([x0, y0, x1, y1]: number[]): boolean => Math.min(Math.abs(x1! - x0!), Math.abs(y1! - y0!)) < SQUARE;
  const isNone: Look = { isDesign: false, box: trim, pages: [page], isAlone: false, doubt: null };
  if (!isKept && found && !found.images.length && !found.drawings.length && (found.rules ?? []).every(isLine) && !book.cleared.has(number)) return isNone;
  const own = said.map(({ size, spots, isDrawn }) => ({ isDrawn, letters: boxesAt(printed, spots, size, book.isVertical).map((box) => shifted(box, left, top)) }));
  const drawn = await withoutText(pdf, number, SCALE);
  const bare = cropped(drawn, scaled(trim, SCALE));
  if (!bare.data.length) return null;
  const inPage = (box: Box): Box => shifted(box, -trim.x0, -trim.y0);

  /** The share of a letter's box that passes a test, by pixels. */
  const shareOf = (box: Box, passes: (i: number) => boolean): number => {
    const { x0, y0, x1, y1 } = scaled(inPage(box), SCALE);
    let [count, some] = [0, 0];
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(bare.height, y1); y += 1) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(bare.width, x1); x += 1) {
        count += 1;
        if (passes((y * bare.width + x) * 4)) some += 1;
      }
    }
    return count ? some / count : 0;
  };
  const letters = own.flatMap((one) => one.letters);
  const isOnGround = letters.length > 0 && letters.filter((box) => shareOf(box, (i) => isDark(bare, i)) > 0.5).length >= ON_GROUND * letters.length;

  const [across, down] = [Math.ceil(bare.width / SQUARE), Math.ceil(bare.height / SQUARE)];
  const squares = new Set<number>();
  for (let y = 0; y < bare.height; y += 1) for (let x = 0; x < bare.width; x += 1) if (isDark(bare, (y * bare.width + x) * 4)) squares.add(Math.floor(y / SQUARE) * across + Math.floor(x / SQUARE));
  if (!isKept && !isOnGround && squares.size < DRAWN * across * down) return isNone;

  const all = await pdf.render(number, SCALE);
  const whole = cropped(all, scaled(trim, SCALE));
  if (bare.data.length !== whole.data.length) return null;
  // The folio and the running head are of the book, not of the page.
  const marks = heads.map((i) => scaled(letterBox(printed.x[i]!, printed.y[i]!, 12, book.isVertical), SCALE));
  const ink = inkOf(whole, { x0: 0, y0: 0, x1: whole.width, y1: whole.height }, undefined, marks);
  if (!ink) return null;
  const seen = scaled(ink, 1 / SCALE);
  const isFull = seen.x0 <= BLEEDS && seen.y0 <= BLEEDS && seen.x1 >= width - BLEEDS && seen.y1 >= height - BLEEDS;
  const shown = isFull ? trim : shifted({ x0: Math.max(0, seen.x0 - MARGIN), y0: Math.max(0, seen.y0 - MARGIN), x1: Math.min(width, seen.x1 + MARGIN), y1: Math.min(height, seen.y1 + MARGIN) }, trim.x0, trim.y0);

  const isSeen = own.every(({ letters: all, isDrawn }) => isDrawn || all.length > 0 && all.every((letter) => shareOf(letter, (i) => [0, 1, 2].some((c) => Math.abs(whole.data[i + c]! - bare.data[i + c]!) > SEEN)) > 0));
  // The other page of a spread may have pictures of its own, or be one with this.
  const others = print.flatMap((one, at) => {
    if (one.number !== number || one === printed) return [];
    const { width: across, height: down } = layout.pages[at - match.offset] ?? layout.pages[page]!;
    const half = shifted({ x0: 0, y0: 0, x1: across, y1: down }, one.left, one.top);
    const [other, said] = [drawn, all].map((own) => cropped(own, scaled(half, SCALE))) as [Raster, Raster];
    return [{ page: at - match.offset, half, isBare: !other.data.some((value, i) => Math.abs(value - said.data[i]!) > SEEN), isBlank: !inkOf(other, { x0: 0, y0: 0, x1: other.width, y1: other.height }) }];
  });
  const joined = isFull && !apart ? others.filter(({ half, isBare }) => isBare && isOneGround(drawn, scaled(trim, SCALE), scaled(half, SCALE))) : [];
  const { x0, y0, x1, y1 } = [shown, ...joined.map(({ half }) => half)].reduce(around);
  // A pattern may go on to the edge of the page, where the next one or a crop mark begins.
  const box = apart ? clipped(shifted(grown(apart, EDGED), left, top), grown(trim, -CUT)) : isFull ? { x0: x0 + CUT, y0: y0 + CUT, x1: x1 - CUT, y1: y1 - CUT } : { x0, y0, x1, y1 };
  const names = said.filter((one) => !one.isNumber);
  const isLegible = Math.max(...(names.length ? names : said).map(({ size }) => size)) * PHONE >= LEGIBLE * (box.x1 - box.x0);
  const isAlone = others.every((one) => joined.includes(one) || (one.isBare && one.isBlank));
  return { isDesign: true, box, pages: [page, ...joined.flatMap((one) => (layout.pages[one.page] ? [one.page] : []))], isAlone, doubt: !isSeen ? "unfound" : !isLegible ? "small" : null };
}

/** What pages were found to look like, as drawing one takes long and no choice changes it but what is its title. */
const looks = new WeakMap<IdmlBook, Map<string, Promise<Look | null>>>();
const look = (book: IdmlBook, pdf: PdfSource, page: number, said: Said[], heads: number[], how: Looked = {}): Promise<Look | null> => remembered(looks, book, JSON.stringify([page, said, how]), () => lookAt(book, pdf, page, said, heads, how));

/** Cuts out the pages that are designed as a whole around their titles, numbered on from `count`. */
export async function cutOpeners(book: IdmlBook, pdf: PdfSource, processor: ImageProcessor, levels: number[], bookTitle: string, count: number): Promise<Openers> {
  if (!pdf.renderWithout) return { openers: [], report: [] };
  const { print, match, paragraphs } = book;
  // A sign alone has no letters.
  const hasLetters = (index: number): boolean => lettersOf(textOf(paragraphs[index]!)) !== "";
  // What is in one story with its title is the text it stands over, not an epigraph.
  const isOverText = ({ titles, words }: Bare): boolean => words.some((word) => titles.some((title) => paragraphs[word]!.story === paragraphs[title]!.story));
  /** The title of the book and what is under it, as every page between the parts has them. */
  const titled = new Map<number, Set<number>>();
  const found: { bare: Bare; level: number; look: Look; isDrawn: boolean; isOverText: boolean }[] = [];
  const repeated = [...repeatedWords(book.leftOut.filter(({ size = 0 }) => size >= SHOWN * book.usual.size))];
  const bares = barePages(book, levels, bookTitle).map((bare) => ({ ...bare, level: Math.min(...bare.titles.map((index) => levels[index]!)), shown: shownOn(book, bare, repeated) }));
  const [title, name] = [bookTitle, mainTitle(bookTitle)].map(lettersOf) as [string, string];
  for (const { level, shown, ...bare } of bares) {
    // The title of the book over that of a part is one design with it, though all of it is text on white paper.
    const elsewhere = bares.filter((other) => other.page !== bare.page && other.level === level).flatMap((other) => other.shown);
    const again = shown.filter((one) => elsewhere.some((other) => other.said === one.said && isSamePlace(one, other)));
    const isTitled = again.some(({ said }) => title.includes(said) || (name.length > 1 && said.includes(name)));
    if (isTitled) {
      const own = new Set(again.flatMap((one) => one.own));
      titled.set(bare.page, own);
      bare.heads = bare.heads.filter((i) => !own.has(i));
      bare.loose = [...new Set([...bare.loose, ...own])].sort((a, b) => a - b);
    }
    const { page, spots, titles, words, loose, heads, isLong } = bare;
    const printed = print[page + match.offset]!;
    const boxOf = (own: number[], size: number): Box[] => (own.length ? [boxesAt(printed, own, size, book.isVertical).reduce(around)] : []);
    const at = new Map([...titles, ...words].flatMap((index) => boxOf(spots.get(index)!, paragraphs[index]!.size ?? 10).map((box) => [index, box] as const)));
    const named = titles.filter(hasLetters);
    const { drawn, apart, others } = drawnOpener(book, page, named, words, at, loose.flatMap((i) => boxOf([i], 10)), await picturesOn(book, pdf, printed.number));
    const own = apart && (await isAllOf(book, pdf, page, [apart, ...others])) ? apart : null;
    if (isLong && !own) continue;
    const seen = await look(book, pdf, page, named.map((index) => ({ ...saidBy(book, bare, index), isDrawn: drawn.has(index) })), heads, { apart: own, isKept: isTitled });
    if (!seen) continue;
    const isLost = !own && words.some((index) => hasLetters(index) && !at.has(index));
    const isMixed = new Set(titles.map((index) => levels[index])).size > 1;
    found.push({
      bare: own ? { ...bare, words: [] } : bare, level, isDrawn: drawn.size > 0, isOverText: isOverText(bare),
      look: { ...seen, doubt: !seen.isDesign ? (again.length ? "set" : null) : isLost ? "unfound" : seen.doubt ?? (isMixed ? "levels" : null) },
    });
  }
  /** How many pages of a level can be kept, and whether they are most of it, by those with no more than an epigraph. */
  const kept = new Map([...new Set(found.map(({ level }) => level))].map((level) => {
    const all = found.filter((one) => one.level === level && !one.bare.isLong && (one.look.isDesign || !one.isOverText));
    const { length } = all.filter(({ look: { isDesign, doubt } }) => isDesign && !doubt);
    return [level, { length, isMost: length >= MOST * all.length }];
  }));
  const doubts: { number: number; why: Doubt }[] = [];
  const openers: Opener[] = [];
  const told: number[] = [];
  const cut = cutter(book, pdf, processor);
  for (const { bare, level, isDrawn, look: { isDesign, box, pages, isAlone, doubt } } of found) {
    const { number } = print[bare.page + match.offset]!;
    if (!isDesign) {
      if (doubt) doubts.push({ number, why: doubt });
      continue;
    }
    const { length, isMost } = kept.get(level)!;
    if (bare.isLong && length < APART_LEAST) continue;
    const why = doubt ?? (isMost ? null : "odd");
    const data = why ? null : (await cut(number, box, undefined, "page")).data;
    if (!data) {
      doubts.push({ number, why: why ?? "text" });
      continue;
    }
    // Print may say a title twice in one place.
    const known = lettersOf([...bare.titles, ...bare.words].map((index) => textOf(paragraphs[index]!)).join(""));
    const loose = saidAt(print[bare.page + match.offset]!, bare.loose.filter((i) => !titled.get(bare.page)?.has(i))).split(" ").filter((one) => !known.includes(lettersOf(one))).join(" ");
    if (isDrawn) told.push(number);
    openers.push({ image: pictureFile(count + openers.length + 1, data), pages, number, box, titles: bare.titles, words: bare.words, loose, isAlone });
  }
  const report: ReportItem[] = [];
  if (openers.length) {
    const pages = pagesOf(openers.map(({ number }) => number));
    report.push({ level: "green", code: "opener-pages", message: `有 ${openers.length} 頁章首頁的標題和圖是一個整體，已保留整頁設計，標題仍在目錄，圖片說明也有標題；如要改用文字標題，請到上方「排版選項」選擇`, detail: `PDF 第 ${pages.join("、")} 頁`, pages });
  }
  if (told.length) report.push({ level: "yellow", code: "opener-drawn", message: `有 ${told.length} 頁章首頁的標題在 PDF 是圖形字，已按位置和字數跟 INDD 的標題核對，並保留整頁設計；請看一看圖內的標題和目錄是否相同`, detail: `PDF 第 ${pagesOf(told).join("、")} 頁`, pages: pagesOf(told) });
  // Words drawn as shapes are known to no one but who sees them.
  const lettered = pagesOf(openers.filter(({ number, box }) => book.lettering.some((one) => one.number === number && overlap(one.box, box) > 0)).map(({ number }) => number));
  if (lettered.length) report.push({ level: "yellow", code: "opener-lettering", message: `有 ${lettered.length} 頁章首頁的圖內可能有圖形字，圖片說明沒有這些字；請核對，如有欠缺請自行補上`, detail: `PDF 第 ${lettered.join("、")} 頁`, pages: lettered });
  if (doubts.length) {
    report.push({ level: "yellow", code: "opener-unsure", message: `有 ${doubts.length} 頁章首頁可能是整頁設計，未能確定，已用文字標題，請核對`, detail: doubts.map(({ number, why }) => `PDF 第 ${number} 頁：${DOUBT[why]}`).join("\n"), pages: pagesOf(doubts.map(({ number }) => number)) });
  }
  return { openers, report };
}

export interface TitlePages {
  /** Those that go in as pictures of themselves. */
  plates: Plate[];
  /** The pages of the PDF these are all of. */
  alone: number[];
  report: ReportItem[];
}

/** Who wrote the book, as a title page in Chinese says it. */
const writtenBy = (author: string, lang = "zh"): string => (author && isChinese(lang) && !/(?:[著編编譯译绘繪]|著者|作者|\s[文圖图])$/u.test(author) ? `${author} 著` : author);
/** Lettering lower than this, in points, is of an imprint or a dedication rather than of a title. */
const TITLE_HIGH = 12;
/** A line of the book's title in letters this large, in points, is its title page's, not its imprint's. */
const TITLE_SIZE = 18;

/**
 * The page before `first` that has nothing but drawings, among them the largest lettering of any such page, null where none is large enough.
 * The first page of the book is its cover or half title where there is another.
 */
function letteredPage({ paragraphs, print, match, layout, lettering }: IdmlBook, first: number): number | null {
  const pages = print.flatMap((printed, at) => {
    const page = at - match.offset;
    const own = layout.pages[page];
    if (!own || page < 0 || page >= first) return [];
    if (printed.letters.length || wordsOn(paragraphs, page).length) return [];
    const trim = shifted({ x0: 0, y0: 0, x1: own.width, y1: own.height }, printed.left, printed.top);
    const lines = lettering.filter(({ number, box }) => number === printed.number && overlap(box, trim) > 0);
    const high = Math.max(0, ...lines.map(({ box }) => Math.min(box.y1 - box.y0, box.x1 - box.x0)));
    return high >= TITLE_HIGH ? [{ page, high }] : [];
  });
  const inside = pages.length > 1 ? pages.filter(({ page }) => page > 0) : pages;
  return inside.sort((a, b) => b.high - a.high)[0]?.page ?? null;
}

/** A space as wide as this many of the steps between letters parts two names. */
const APART = 1.6;

/** Some letters of a page as they are printed, those apart from the rest told apart. */
function saidAt({ letters, x, y }: PrintedPage, spots: number[]): string {
  const step = (i: number): number => Math.hypot(x[spots[i]!]! - x[spots[i - 1]!]!, y[spots[i]!]! - y[spots[i - 1]!]!);
  const steps = spots.map((_, i) => (i ? step(i) : 0));
  const usual = middleOf(steps.slice(1));
  return spots.map((at, i) => (i && steps[i]! > APART * usual ? " " : "") + letters[at]!).join("");
}

/**
 * Cuts out the title pages, before the first chapter, whose title is drawn or is one with an illustration or a ground,
 * numbered on from `count`, and tells of words such a page should have and has not.
 */
export async function cutTitlePages(book: IdmlBook, pdf: PdfSource, processor: ImageProcessor, titles: ReadonlySet<number>, meta: Pick<BookMeta, "title" | "author" | "lang">, count: number): Promise<TitlePages> {
  const { print, match, paragraphs } = book;
  const title = lettersOf(meta.title);
  // A subtitle may stand apart from the title, or not at all.
  const name = lettersOf(mainTitle(meta.title));
  const out: TitlePages = { plates: [], alone: [], report: [] };
  if (!pdf.renderWithout || !title) return out;
  const isBookTitle = (index: number): boolean => title.startsWith(lettersOf(textOf(paragraphs[index]!)));
  const isBookTitlePart = (index: number): boolean => title.includes(lettersOf(textOf(paragraphs[index]!)));
  const first = paragraphs.find((_, index) => titles.has(index) && !isBookTitle(index))?.page ?? -1;
  const ownedOn = ownedIn(book);
  const cut = cutter(book, pdf, processor);
  let [isTitleDrawn, isTitleSaid, isTitleSet, isNamed] = [false, false, false, false];
  const texts: number[] = [];
  /** Puts a page in as a picture of itself that says so much, and tells whether it could. */
  const add = async (page: number, seen: Pick<Look, "box" | "isAlone">, said: string[], words: number[]): Promise<boolean> => {
    const { number, left, top } = print[page + match.offset]!;
    const { data } = await cut(number, seen.box, undefined, "page");
    if (!data) return false;
    out.plates.push({ image: pictureFile(count + out.plates.length + 1, data, said.filter(Boolean).join("｜")), page, box: shifted(seen.box, -left, -top), isFull: true, isImageOnly: false, caption: [], words });
    if (seen.isAlone) out.alone.push(number);
    return true;
  };
  // Each of its authors may have a line of their own.
  const names = meta.author.split(/[、，,;；/／&＆]/).map((one) => one.trim()).filter(Boolean);
  const authors = names.map(lettersOf);
  for (let page = 0; page < first; page += 1) {
    const at = page + match.offset;
    const printed = print[at];
    if (!printed) continue;
    isTitleSet ||= paragraphs.some((para) => para.page === page && (para.size ?? 0) >= TITLE_SIZE && lettersOf(textOf(para)).startsWith(name));
    const { letters } = printed;
    isNamed ||= [name, ...authors].some((one) => one.length > 1 && letters.includes(one));
    if (letters.length > OTHER_LETTERS) continue;
    // Two names or more are seldom in the order print has them.
    const all = wordsOn(paragraphs, page);
    // It may be on lines of its own, but a word of a sentence is none.
    const lines = all.map((index) => lettersOf(textOf(paragraphs[index]!)));
    const isName = lines.some((_, from) => lines.some((__, to) => to >= from && lines.slice(from, to + 1).join("") === name));
    const [hasTitle, hasAuthor] = [isName || letters.includes(title), authors.every((one) => one.length > 1 && letters.includes(one)) && authors.length > 0];
    if (!hasTitle && !hasAuthor) continue;
    // Who wrote the book may stand by a picture as a caption does.
    const sparse = sparseOn(book, at, all, ownedOn, true);
    if (!sparse || all.some((index) => lettersOf(textOf(paragraphs[index]!)).length > sparse.spots.get(index)!.length)) continue;
    const { loose, heads } = sparse;
    // A letter of the title that no font has may be a picture in its line.
    const [isNameLacking, isTitleLacking] = [name, title].map((one) => [...one].some((letter) => !letters.includes(letter)));
    const isPartDrawn = all.some((index, i) => {
      if (!lines[i] || !isBookTitlePart(index) || !paragraphs[index]!.inlines.some(({ kind }) => kind === "graphic")) return false;
      // A subtitle may not be there at all, so only its own line tells that some of it is drawn.
      return isNameLacking || (isTitleLacking && !name.includes(lines[i]!));
    });
    const seen = await look(book, pdf, page, [...all.map((index) => saidBy(book, sparse, index)), { size: 10, isNumber: false, spots: loose }].filter((one) => one.spots.length), heads, { isKept: isPartDrawn });
    const isDrawn = !hasTitle || isPartDrawn;
    const missing = names.filter((_, i) => !letters.includes(authors[i]!));
    const by = missing.length === names.length ? meta.author : missing.join("、");
    const said = [...(isDrawn ? [meta.title, writtenBy(by, meta.lang)] : []), ...all.filter((index) => !isPartDrawn || !isBookTitlePart(index)).map((index) => onOneLine(paragraphs[index]!)), saidAt(printed, loose)];
    if (seen?.isDesign && seen.doubt !== "unfound" && (await add(page, seen, said, all))) {
      isTitleDrawn ||= isDrawn;
      continue;
    }
    // What only the picture of a page says is lost with it.
    texts.push(printed.number);
    isTitleSaid ||= isName || all.some((index) => lettersOf(textOf(paragraphs[index]!)).includes(title));
  }
  // Where all of a title page is drawn, no letter of it tells whose it is.
  const isFound = out.plates.length > 0;
  const drawn = isFound || isTitleSaid || isTitleSet ? null : letteredPage(book, first);
  if (drawn !== null) {
    const seen = await look(book, pdf, drawn, [], [], { isKept: true });
    if (seen && (await add(drawn, seen, [meta.title, writtenBy(meta.author, meta.lang)], []))) isTitleDrawn = true;
  }
  const pages = out.plates.map(({ page }) => print[page + match.offset]!.number);
  if (pages.length) {
    out.report.push({
      level: isTitleDrawn ? "yellow" : "green", code: "title-pages", pages,
      message: `書名頁（PDF 第 ${pages.join("、")} 頁）的書名和圖是一個整體，已保留整頁設計${isTitleDrawn ? "。書名有圖形字，圖片說明用了你輸入的書名和作者，請核對" : ""}`,
    });
  }
  if (!isFound && texts.length && !isTitleSaid) {
    out.report.push({ level: "yellow", code: "title-page-lacks", pages: pagesOf(texts), message: `書名頁的文字沒有書名「${meta.title}」，可能是圖形，請自行補上` });
  }
  // Neither is anywhere before the first chapter, so either there is no title page or what was typed in is not what print has.
  if (first > 0 && !pages.length && !isNamed && !isTitleSet) {
    out.report.push({ level: "yellow", code: "title-page-unfound", message: `找不到書名頁：書內的文字沒有你輸入的書名「${meta.title}」${meta.author ? `和作者「${meta.author}」` : ""}，可能是資料填錯，也可能是圖形字，請核對` });
  }
  return out;
}
