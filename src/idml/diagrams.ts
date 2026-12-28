import { append } from "./lists.js";
import type { PdfPictures, PdfSource } from "../tables/pdf.js";
import { parseChineseNumber } from "../rules/chapter-numbers.js";
import type { ImageProcessor } from "../types.js";
import { cutter, pictureFile } from "./capture.js";
import { areaOf, around, clipped, fromPdf, gridOf, grown, joinedBy, overlap, shifted, type Layout } from "./layout.js";
import { shownImages, type SkippedPicture } from "./pictures.js";
import type { Plate } from "./plates.js";
import { letterBox, lettersOf, ownersOf, reachIn, type PrintedPage } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import type { Box, Graphic } from "./types.js";

/** A picture and the names set on it or right beside it, each in a frame or a cell of its own, which mean nothing apart. */
export interface Diagram {
  page: number;
  /** All it takes up, from the top left of its page. */
  box: Box;
  /** Its words, by their positions. */
  words: number[];
  /** What is said under or over it, likewise. */
  caption: number[];
  /** Whether its lines are those of a table, which is cut out as one. */
  isTable: boolean;
  /** The picture placed in the file that it is, by its id, which stays where that is; none for one that only print has. */
  picture?: string;
  /** The pictures of the file that are in the book only as parts of it. */
  files?: SkippedPicture[];
}

/** A drawing that takes this much of the page is its ground, and one that takes less than that is a mark. */
const GROUND = 0.6;
const LEAST = 0.02;
/** A line no thicker than this, in points, takes this much of the height or the width of a page. */
const RULE = 3;
const ALONG = 0.9;
/** Its names stand no further from it than this, in points. */
const BESIDE = 12;
/** So many names at the least, each no longer than this and not much larger than the text. */
const NAMES = 3;
const NAME_LETTERS = 20;
const LARGER = 1.2;
const SENTENCE = /[。！？!?；;]\s*$|[。！？].*[。！？]/s;
/** A line that numbers a picture or tells where it is from is said under it. */
export const SAID = /^\s*[〈《【（(▲△▼]?\s*(?:[附]?[圖图図表]\s*[\d一二三四五六七八九十]|(?:資料|资料|圖片|图片)?(?:來源|来源|出處|出处)|攝影|摄影|Fig|Table|Source)/i;

/** What someone is to fill in, and a step of what is to be done. */
const BLANK = /[：:]\s*[_＿…⋯.．\s]*$/;
const STEP = /^\s*(?:[(（]?(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[)）.．、:：]?|([①-⑳]))\s*\p{L}/u;
/** Whether most of some names are blanks to fill in, or steps in turn, which are read as text wherever they stand. */
function areRead(texts: string[]): boolean {
  if (texts.filter((text) => BLANK.test(text)).length * 2 > texts.length) return true;
  const steps = texts.flatMap((text) => {
    const [, number, ringed] = STEP.exec(text) ?? [];
    return ringed ? [ringed.codePointAt(0)! - "①".codePointAt(0)! + 1] : number ? [parseChineseNumber(number) ?? 0] : [];
  }).sort((a, b) => a - b);
  return steps.length * 2 > texts.length && steps.slice(1).every((step, i) => step === steps[i]! + 1);
}

interface Name {
  indexes: number[];
  box: Box;
  /** Where each of its words stand, by what they are in: a frame, or a cell. */
  spots: Box[];
  texts: string[];
  isCaption: boolean;
  /** Whether they are several lines, as a key to the signs is, each of them short. */
  isKey?: boolean;
}

/** Whether there is something among its words that is none. */
const hasMore = ({ inlines }: Pick<BookPara, "inlines">): boolean => inlines.some(({ kind }) => kind === "note" || kind === "graphic");

/** Shapes no further apart than this touch. */
const TOUCH = 1;

/** Whether some of a few names stand apart from each other both across the page and down it; a list or a verse has them all in one row. */
function areSpread(spots: Box[]): boolean {
  const apart = (from: (box: Box) => number, to: (box: Box) => number): number => {
    let [count, end] = [0, -Infinity];
    for (const one of [...spots].sort((a, b) => to(a) - to(b))) if (from(one) >= end) [count, end] = [count + 1, to(one)];
    return count;
  };
  return apart(({ x0 }) => x0, ({ x1 }) => x1) > 1 && apart(({ y0 }) => y0, ({ y1 }) => y1) > 1;
}

/** Whether all that is drawn is a frame around each of the names, which are then words set in frames and no names of parts of a picture. */
function areFramed(lines: Box[], spots: Box[]): boolean {
  const among = (box: Box): number => spots.filter((one) => overlap(one, box) > 0.5 * areaOf(one)).length;
  // One around several of them is the ground they are on.
  const frames = joinedBy(lines.filter((one) => among(one) < 2).map((box) => ({ box })), (a, b) => ({ box: around(a.box, b.box) }), TOUCH);
  return frames.length > 1 && frames.every(({ box }) => among(box) === 1);
}

/** Of a frame, or its letters, this much is on a picture that it is of. */
const ON = 0.5;
/** On a picture placed in the text, fewer names tell. */
const NAMES_PLACED = 2;

/** Finds the drawings and images that have names on and around them, on pages where nothing else stands among those. */
export function diagramsIn({ paragraphs, layout, print, offset, body, isVertical, pictures: known, isOther }: {
  paragraphs: BookPara[]; layout: Layout; print: PrintedPage[]; offset: number; body: number; isVertical: boolean;
  /** Those placed in the file, by their ids. */
  pictures: ReadonlyMap<string, Graphic>;
  /** What is known as something else, such as a title that is in the printed contents. */
  isOther: (index: number) => boolean;
}, found: PdfPictures[]): Diagram[] {
  const out: Diagram[] = [];
  /** Those with one name alone, which may as well be a caption printed over them. */
  const lone: Diagram[] = [];
  const owners = ownersOf(paragraphs, print);
  const byPage = new Map<number, number[]>();
  paragraphs.forEach(({ page }, index) => append(byPage, page, index));
  const pagesOf = new Map<string, Set<number>>();
  for (const para of paragraphs) {
    const text = lettersOf(textOf(para));
    if (text.length > 1) pagesOf.set(text, (pagesOf.get(text) ?? new Set()).add(para.page));
  }
  const isElsewhere = (index: number): boolean => (pagesOf.get(lettersOf(textOf(paragraphs[index]!)))?.size ?? 0) > 1;
  for (const [page, own] of byPage) {
    const [size, printed] = [layout.pages[page], print[page + offset]];
    if (!size || !printed) continue;
    const pictures = found[printed.number - 1];
    if (!pictures) continue;
    const whole = { x0: 0, y0: 0, x1: size.width, y1: size.height };
    const taken = new Set<Name>();
    const all = namesOn(page);
    const names = all.filter(({ isKey }) => !isKey);
    /** Whether a box has other words of the page in it than some of its own; those printed as outlines are known by their frame alone. */
    const hasOthers = (box: Box, mine: ReadonlySet<number>, isApart = false): boolean => {
      const letters = owners.get(page + offset);
      const isAmong = (i: number): boolean => printed.x[i]! > box.x0 && printed.x[i]! < box.x1 && printed.y[i]! > box.y0 && printed.y[i]! < box.y1;
      return printed.x.some((_, i) => { const owner = letters?.get(i); return isAmong(i) && owner !== undefined && !mine.has(owner); })
        || own.some((index) => !mine.has(index) && (!isApart || paragraphs[index]!.isPlaced) && !paragraphs[index]!.place && textOf(paragraphs[index]!).trim() && layout.frames.some((one) => one.page === page && one.story === paragraphs[index]!.story && overlap(one.box, box) > 0));
    };
    // What is set in frames on a picture of the text is of it, however few they are and however often such a name is said.
    for (const [id, { box: drawn, page: at, pages, isInText }] of known) {
      if (at !== page || pages.length > 1 || !isInText || areaOf(drawn) >= GROUND * areaOf(whole)) continue;
      const on = all.filter((one) => !taken.has(one) && !one.isCaption && overlap(one.box, drawn) > ON * areaOf(one.box));
      if (!on.length || areRead(on.flatMap(({ texts }) => texts))) continue;
      const box = clipped(on.map((one) => one.box).reduce(around, drawn), whole);
      const words = on.flatMap(({ indexes }) => indexes).sort((a, b) => a - b);
      // The text that the picture stands in is around it, wherever its frame is.
      if (hasOthers(box, new Set(words), true)) continue;
      for (const one of on) taken.add(one);
      (on.length < NAMES_PLACED ? lone : out).push({ page, box, words, caption: [], isTable: false, picture: id });
    }
    // What is said again on other pages is a list of what is there.
    if (names.filter(({ indexes }) => indexes.some((index) => isElsewhere(index))).length > 1) continue;
    if (names.flatMap(({ spots }) => spots).length < NAMES) continue;
    const here = (box: Box): Box => clipped(shifted(box, -printed.left, -printed.top), whole);
    const isThere = (box: Box): boolean => box.x1 >= box.x0 && box.y1 >= box.y0 && box.x1 - box.x0 + box.y1 - box.y0 > 1 && areaOf(box) < GROUND * areaOf(whole);
    const [drawings, rules] = [pictures.drawings, pictures.rules].map((all = []) => all.map((one) => here(fromPdf(one, printed.view)))) as [Box[], Box[]];
    // A line all along the page or across it is of its design.
    const isOfPage = (box: Box): boolean => Math.min(box.x1 - box.x0, box.y1 - box.y0) <= RULE && (box.x1 - box.x0 >= ALONG * size.width || box.y1 - box.y0 >= ALONG * size.height);
    const lines = [...drawings, ...rules];
    const images = shownImages({ layout, print, offset }, printed.number, pictures.images).map(here);
    const shapes = joinedBy([...lines, ...images].filter(isThere).map((box) => ({ box })), (a, b) => ({ box: around(a.box, b.box) }));
    for (const { box: drawn } of shapes.sort((a, b) => areaOf(b.box) - areaOf(a.box))) {
      if (areaOf(drawn) < LEAST * areaOf(whole)) continue;
      const near = names.filter((one) => !taken.has(one) && overlap(one.box, grown(drawn, BESIDE)) > 0);
      // A caption stands clear of what it is of.
      const on = near.filter(({ box, isCaption }) => !isCaption || overlap(box, drawn) > 0.5 * areaOf(box));
      if (on.flatMap(({ spots }) => spots).length < NAMES || !on.some(({ box }) => overlap(box, drawn) > 0)) continue;
      // Where all the others are on it, the one line right under or over it that is set another way is its caption.
      const outside = on.filter((one) => overlap(one.box, drawn) <= 0.5 * areaOf(one.box));
      const [line] = outside;
      const caption = line && outside.length === 1 && !on.some((one) => one !== line && lookOf(one) === lookOf(line)) && (line.box.y0 >= drawn.y1 - BESIDE / 2 || line.box.y1 <= drawn.y0 + BESIDE / 2) ? line : undefined;
      if (caption) on.splice(on.indexOf(caption), 1);
      const spots = on.flatMap((one) => one.spots);
      if (spots.length < NAMES || !areSpread(spots) || areRead(on.flatMap(({ texts }) => texts))) continue;
      // Joined by those, what is there is no one picture.
      if (lines.some((one) => isOfPage(one) && overlap(grown(one, 1), drawn) > 0)) continue;
      const parts = lines.filter((one) => isThere(one) && overlap(grown(one, 1), drawn) > 0);
      if (!images.some((one) => overlap(one, drawn) > 0) && areFramed(parts, spots)) continue;
      const box = clipped(on.map((one) => one.box).reduce(around, drawn), whole);
      const words = on.flatMap(({ indexes }) => indexes).sort((a, b) => a - b);
      const mine = new Set([...words, ...(caption?.indexes ?? [])]);
      if (hasOthers(box, mine)) continue;
      for (const one of [...on, ...(caption ? [caption] : [])]) taken.add(one);
      out.push({ page, box, words, caption: caption?.indexes ?? [], isTable: !!gridOf(drawn, rules.filter((one) => overlap(grown(one, 1), drawn) > 0), spots.map(({ x0, y0, x1, y1 }) => ({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 }))) });
    }
  }
  const styles = new Set(out.flatMap(({ picture, words }) => (picture ? words.map((index) => paragraphs[index]!.styleName) : [])));
  return [...out, ...lone.filter(({ words }) => words.every((index) => paragraphs[index]!.styleName && styles.has(paragraphs[index]!.styleName)))];

  /** How its first words are set. */
  function lookOf({ indexes: [first] }: Name): string {
    const { styleName, size, bold } = paragraphs[first!]!;
    return [styleName, size, bold].join("|");
  }

  function namesOn(page: number): Name[] {
    const own = byPage.get(page)!;
    const isName = (text: string): boolean => { const { length } = lettersOf(text); return length > 0 && length <= NAME_LETTERS && !SENTENCE.test(text); };
    const spot = (para: Pick<BookPara, "place" | "inlines" | "size">): Box | null => {
      if (!para.place || para.place.page !== page + offset) return null;
      const { at } = para.place;
      const { x, y } = print[page + offset]!;
      return x.slice(at, at + Math.max(1, reachIn(print, para.place, para))).map((left, i) => letterBox(left, y[at + i]!, para.size ?? body, isVertical)).reduce(around);
    };
    const stories = new Map<string, number[]>();
    const tables = new Map<number, number[]>();
    for (const index of own) {
      const para = paragraphs[index]!;
      if (para.isPicture || !textOf(para).trim()) continue;
      if (para.table !== null) append(tables, para.table, index);
      else append(stories, para.story, index);
    }
    const names: Name[] = [];
    for (const [story, indexes] of stories) {
      const paras = indexes.map((index) => paragraphs[index]!);
      // A note is called for from the text, which a picture has none of.
      if (paras.some(hasMore)) continue;
      const text = paras.map(textOf).join("");
      const isKey = !isName(text) && paras.length > 1 && paras.every((para) => isName(textOf(para)));
      if (!(isKey || isName(text)) || SAID.test(text) || !paras.every((para, i) => para.isPlaced && (para.size ?? 0) <= LARGER * body && !isOther(indexes[i]!))) continue;
      const frame = layout.frames.find((one) => one.page === page && one.story === story)?.box;
      const spots = paras.flatMap((para) => spot(para) ?? []);
      const box = spots.length ? spots.reduce(around) : frame;
      if (box) names.push({ indexes, box, spots: [box], texts: [text], isCaption: paras.some(({ isCaption }) => isCaption), ...(isKey && { isKey }) });
    }
    for (const indexes of tables.values()) {
      const cells = indexes.flatMap((index) => paragraphs[index]!.cells ?? []).filter((cell) => textOf(cell).trim());
      if (!cells.length || cells.some(hasMore) || !cells.every((cell) => isName(textOf(cell))) || indexes.some(isOther)) continue;
      const spots = cells.flatMap((cell) => spot(cell) ?? []);
      if (spots.length) names.push({ indexes, box: spots.reduce(around), spots, texts: cells.map(textOf), isCaption: false });
    }
    return names;
  }
}

/** Cuts them out of the PDF as they are printed, numbered on from `count`, but for the tables, which are cut out as such. */
export async function cutDiagrams(book: IdmlBook, pdf: PdfSource, processor: ImageProcessor, count: number): Promise<Plate[]> {
  const cut = cutter(book, pdf, processor);
  const plates: Plate[] = [];
  for (const { page, box, words, caption, isTable, picture } of book.diagrams) {
    if (isTable || picture) continue;
    const { number, left, top } = book.print[page + book.match.offset]!;
    const { data, isTurned } = await cut(number, shifted(box, left, top), undefined, "labelled");
    if (data) plates.push({ image: { ...pictureFile(count + plates.length + 1, data), hasWords: true, ...(isTurned && { isTurned }) }, page, box, isFull: false, isImageOnly: false, caption, words });
  }
  return plates;
}
