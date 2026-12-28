import type { PdfSource } from "../tables/pdf.js";
import { picturesOn } from "./capture.js";
import { inTurns } from "./files.js";
import { areaOf, around, boxOn, clipped, fromPdf, joinedBy, likeness, overlap, shifted } from "./layout.js";
import { SLIGHT, shownImages } from "./pictures.js";
import { lettersOf, reachIn } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import type { Box } from "./types.js";
import { uprightPdf } from "./upright.js";

/** Something on a page that may be a picture, or words that may belong to one, by the number it is shown with. */
export interface Candidate {
  /** P1, P2 for pictures; T1, T2 for words. */
  id: string;
  kind: "picture" | "drawing" | "table" | "text";
  /** From the top left of the PDF's page as it is read, in points. */
  box: Box;
  /** For text that the PDF has, all that its letters take up, which the picture they are of is cut out with. */
  whole?: Box;
  /** The share of the trimmed page, or of both for a spread. */
  share: number;
  /** How many pages of the book show the same file, 0 when it is not known. */
  repeats: number;
  /** The words, for text; the words within, for the others. */
  text: string;
  /** For text, its position in `IdmlBook.paragraphs`. */
  paragraphs: number[];
  /** Whether the book has this picture already. */
  isTaken: boolean;
  /** The pictures that InDesign says are placed there, by their ids. */
  graphics?: string[];
  /** The share of it that the PDF has as images, the rest being drawn as shapes or paper. */
  image?: number;
  /** Whether it goes on, on another page of the PDF. */
  isCut?: boolean;
  /** The side of the page that it goes on over, where that is told. */
  cutAt?: "x0" | "x1";
  /** The file placed there, with the left, top, right and bottom of what shows of it, in shares of the whole. */
  source?: { file: string; crop: number[] };
}

export interface PageCandidates {
  /** The page of the PDF, counted from 1. */
  number: number;
  /** The page as it is trimmed, both of a spread. */
  trim: Box;
  candidates: Candidate[];
}

/** A picture this large is the ground others stand on. */
const GROUND = 0.6;
/** Smaller than this on both sides, in points, it is a mark. */
const SMALL = 14;
/** Narrower than this, it is the edge of the next page's picture. */
const STRIP = 16;
/** As few straight lines as this only underline or part text. */
const RULES = 5;
const THIN = 2;
const SAME = 0.6;
/** What is on so many pages, or used so often, dresses them. */
export const OFTEN = 3;

interface Shape {
  box: Box;
  images: number;
  drawings: number;
  rules: number;
}

const joined = (shapes: Shape[]): Shape[] =>
  joinedBy(shapes, (a, b) => ({ box: around(a.box, b.box), images: a.images + b.images, drawings: a.drawings + b.drawings, rules: a.rules + b.rules }));

/** The pages that each plain shape drawn in the text is on. */
export function lookPages(paragraphs: Pick<BookPara, "drawn" | "page">[]): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  for (const { drawn = [], page } of paragraphs) for (const look of drawn) out.set(look, (out.get(look) ?? new Set()).add(page));
  return out;
}

/** The pages with a picture the build leaves out, which takes judgement, those with small ones alone last, as a caller may send only so many. Tables are left as they are, as lines of text. */
export function pagesToJudge({ files, stray: all, layout, skipped, paragraphs, pictures, print, match }: Pick<IdmlBook, "files" | "stray" | "layout" | "skipped" | "paragraphs" | "pictures" | "print" | "match">): number[] {
  // A picture has no place in the book where the InDesign file has not its page.
  const placed = new Set(print.flatMap(({ number }, at) => (layout.pages[at - match.offset] ? [number] : [])));
  const stray = all.filter(({ number }) => placed.has(number));
  const pages = new Set(stray.filter(({ kind }) => kind !== SLIGHT).map(({ number }) => number));
  for (const { number } of skipped) if (number !== null) pages.add(number);
  const uses = new Map<string, number>();
  const shapes = paragraphs.flatMap(({ inlines, page }) => inlines.flatMap((one) => (one.kind === "graphic" && !pictures.has(one.id) ? [{ page, ornament: one.ornament ?? one.id }] : [])));
  for (const { ornament } of shapes) uses.set(ornament, (uses.get(ornament) ?? 0) + 1);
  // One used over and over parts scenes or marks a list.
  for (const { page } of shapes.filter(({ ornament }) => uses.get(ornament)! < OFTEN)) {
    const number = print[page + match.offset]?.number;
    if (number) pages.add(number);
  }
  // A plain shape may be of a drawing, but seldom is.
  const drawn = [...lookPages(paragraphs)].flatMap(([, own]) => (own.size < OFTEN ? [...own] : [])).flatMap((page) => print[page + match.offset]?.number || []);
  const inOrder = (own: number[]): number[] => inTurns(own.sort((a, b) => a - b), files);
  return [...inOrder([...pages]), ...inOrder([...new Set([...stray.map(({ number }) => number), ...drawn])].filter((number) => !pages.has(number)))];
}

/** The left, top, right and bottom of what shows of a picture, in shares of all of it. */
function cropOf(shown: Box, whole: Box): number[] {
  const [width, height] = [whole.x1 - whole.x0 || 1, whole.y1 - whole.y0 || 1];
  return [(shown.x0 - whole.x0) / width, (shown.y0 - whole.y0) / height, (shown.x1 - whole.x0) / width, (shown.y1 - whole.y0) / height];
}

/** The signs around a letter take no more room than this, in letters. */
const SIGNS_MAX = 4;

/**
 * No less than what letters take up that a PDF has at these places, as those of a line stand there by their left on its foot,
 * and those of a column by the middle of their top. `advance` is the room each takes with the signs after it, which have no place of their own.
 */
function reachOf(xs: number[], ys: number[], size: number, advance: number): Box {
  const down = xs.filter((x, i) => i > 0 && Math.abs(ys[i]! - ys[i - 1]!) > Math.abs(x - xs[i - 1]!)).length;
  const [isLine, isColumn] = [down * 2 < xs.length, down * 2 >= xs.length - 1];
  const along = Math.max(1.1, Math.min(advance, SIGNS_MAX)) * size;
  return { x0: Math.min(...xs) - 0.6 * size, y0: Math.min(...ys) - size, x1: Math.max(...xs) + (isLine ? along : 1.1 * size), y1: Math.max(...ys) + (isColumn ? along : 0.3 * size) };
}

/** How many points across and down tell what share of a box is image. */
const POINTS = 20;

/** Lists what is on a page that may be a picture, and the words around, each with a number to call it by. */
export async function pageCandidates(book: IdmlBook, source: PdfSource, number: number): Promise<PageCandidates> {
  const pdf = uprightPdf(source);
  const { print, match, layout, paragraphs } = book;
  const halves = print.flatMap((page, at) => (page.number === number ? [{ page, at, own: layout.pages[at - match.offset] }] : []));
  const { view } = halves[0]!.page;
  const found = await picturesOn(book, pdf, number);
  const size = layout.pages[0]!;
  const boxOfHalf = ({ page: { left, top }, own = size }: (typeof halves)[number]): Box => ({ x0: left, y0: top, x1: left + own.width, y1: top + own.height });
  const trims = halves.map(boxOfHalf);
  const trim = trims.reduce(around);
  const pageArea = areaOf(trims[0]!);

  const placed = (box: number[]): Box => clipped(fromPdf(box, view), trim);
  const isGround = ({ box }: Shape): boolean => areaOf(box) >= GROUND * pageArea;
  /** What of a shape is on its page, without the strip it bleeds over the fold. */
  const onPages = (box: Box): Box => {
    const own = trims.map((one) => clipped(box, one)).filter((one) => areaOf(one) > 0 && one.x1 - one.x0 > (box.x1 - box.x0 > STRIP ? STRIP : 0));
    return own.length ? own.reduce(around) : box;
  };
  const isThere = (box: Box): boolean => box.x1 > box.x0 - 0.01 && box.y1 > box.y0 - 0.01 && box.x1 - box.x0 + box.y1 - box.y0 > 1;
  const shapesOf = (boxes: Box[], kind: "images" | "drawings" | "rules"): Shape[] =>
    boxes.filter(isThere).map((box) => ({ images: 0, drawings: 0, rules: 0, box: onPages(box), [kind]: 1 }));
  const images = shapesOf(shownImages({ layout, print, offset: match.offset }, number, found?.images ?? []), "images");
  // A line or two by themselves part the text, and belong to no picture they come near.
  const isLine = ({ box }: Shape): boolean => Math.min(box.x1 - box.x0, box.y1 - box.y0) < THIN;
  const rules = joined(shapesOf((found?.rules ?? []).map(placed), "rules").filter((one) => !isGround(one))).filter((one) => one.rules >= RULES || !isLine(one));
  const all = [...images, ...shapesOf((found?.drawings ?? []).map(placed), "drawings"), ...rules];

  // The words on the page, by the paragraphs they are of.
  const words: { box: Box; whole?: Box; text: string; paragraphs: number[] }[] = [];
  paragraphs.forEach((para, index) => {
    const half = halves.find(({ at }) => at === para.page + match.offset);
    if (!half) return;
    const text = textOf(para).trim();
    if (!text) return;
    const { page } = half;
    // Words printed as outlines are known by their frame alone.
    const frame = para.place ? undefined : layout.frames.find((one) => one.story === para.story && one.page === para.page)?.box;
    if (!para.place) {
      if (!frame || !para.isPlaced) return;
      const own = words.find((one) => paragraphs[one.paragraphs[0]!]!.story === para.story && !paragraphs[one.paragraphs[0]!]!.place);
      if (own) {
        own.text += `\n${text}`;
        own.paragraphs.push(index);
      } else words.push({ box: clipped(shifted(frame, page.left, page.top), trim), text, paragraphs: [index] });
      return;
    }
    const spots = (para.cells ?? [para]).flatMap((one) => {
      const { place } = one;
      return place && print[place.page] === page ? Array.from({ length: reachIn(print, place, one) }, (_, i) => place.at + i) : [];
    });
    const [xs, ys] = [spots.map((i) => page.x[i]!), spots.map((i) => page.y[i]!)];
    if (!xs.length) return;
    const pad = (para.size ?? 10) * 0.6;
    const box = { x0: page.left + Math.min(...xs) - pad / 2, y0: page.top + Math.min(...ys) - pad, x1: page.left + Math.max(...xs) + pad, y1: page.top + Math.max(...ys) + pad };
    const whole = around(box, shifted(reachOf(xs, ys, Math.max(...(para.cells ?? [para]).map(({ size, largest }) => largest ?? size ?? 10)), text.length / Math.max(1, lettersOf(text).length)), page.left, page.top));
    const last = words.at(-1);
    // The rows of a table are one.
    if (last && para.table !== null && paragraphs[last.paragraphs.at(-1)!]!.table === para.table) {
      last.box = around(last.box, box);
      last.whole = around(last.whole ?? last.box, whole);
      last.text += `\n${text}`;
      last.paragraphs.push(index);
    } else words.push({ box, whole, text, paragraphs: [index] });
  });

  const pictures: Pick<Candidate, "kind" | "box" | "repeats" | "isTaken" | "graphics" | "isCut" | "cutAt" | "source">[] = [];
  const add = (one: (typeof pictures)[number]): void => {
    const same = pictures.find(({ box }) => likeness(box, one.box) >= SAME);
    if (!same) pictures.push(one);
    else if (one.repeats) Object.assign(same, { repeats: Math.max(same.repeats, one.repeats), isTaken: same.isTaken || one.isTaken });
    if (same && one.isCut) Object.assign(same, { isCut: true, cutAt: same.cutAt ?? one.cutAt });
    if (same && one.graphics) same.graphics = [...(same.graphics ?? []), ...one.graphics];
  };
  const files = new Map<string, Set<number>>();
  // Those pasted in have no file, which makes them no more alike.
  for (const { source, page } of layout.graphics) if (source) files.set(source, (files.get(source) ?? new Set()).add(page));

  // What InDesign says was placed goes first, as it is whole there.
  for (const graphic of layout.graphics) {
    // The part of it that is on this page may be the smaller.
    const half = halves.find(({ at }) => at === graphic.page + match.offset) ?? halves.find(({ at }) => graphic.pages.includes(at - match.offset) || graphic.bled?.includes(at - match.offset));
    if (!half) continue;
    const { left, top } = half.page;
    const box = onPages(clipped(shifted(boxOn(layout, graphic, half.at - match.offset), left, top), trim));
    const here = half.at - match.offset;
    const other = graphic.pages.find((page) => print[page + match.offset]?.number !== number);
    const beyond = other === undefined || !layout.pages[other] ? null : boxOn(layout, { page: other, box: { x0: 0, y0: 0, x1: layout.pages[other]!.width, y1: layout.pages[other]!.height } }, here);
    if (areaOf(box) > 0) add({ kind: "picture", box, ...(beyond && { cutAt: beyond.x0 < 0 ? "x0" as const : "x1" as const }), repeats: files.get(graphic.source ?? "")?.size ?? 0, isTaken: book.pictures.has(graphic.id), graphics: [graphic.id], isCut: [half.at - match.offset, ...graphic.pages].some((page) => print[page + match.offset]?.number !== number), ...(graphic.source && { source: { file: graphic.source, crop: cropOf(box, shifted(boxOn(layout, { page: graphic.page, box: graphic.whole ?? graphic.box }, half.at - match.offset), left, top)) } }) });
  }
  for (const { box, images, rules: lines } of all.filter(isGround)) if (!lines || lines >= RULES) add({ kind: lines ? "table" : images ? "picture" : "drawing", box, repeats: 0, isTaken: false });
  for (const { box, images, drawings, rules } of joined(all.filter((one) => !isGround(one)))) {
    const isTable = rules >= RULES && rules > drawings;
    if ((box.x1 - box.x0 < SMALL && box.y1 - box.y0 < SMALL) || (!images && !drawings && !isTable)) continue;
    add({ kind: isTable && !images ? "table" : images ? "picture" : "drawing", box, repeats: 0, isTaken: false });
  }
  // A table without lines is known by its words.
  for (const { box, paragraphs: own } of words) {
    if (paragraphs[own[0]!]!.table === null) continue;
    const drawn = pictures.find((one) => overlap(one.box, box) > SAME * areaOf(box) && one.kind === "table");
    if (!drawn) add({ kind: "table", box, repeats: 0, isTaken: false });
  }

  // Of a picture over both pages of a spread, one page alone may be meant.
  if (trims.length > 1) {
    for (const one of pictures.filter(({ box }) => trims.every((half) => overlap(box, half) >= GROUND * areaOf(half)))) for (const half of trims) add({ ...one, graphics: undefined, cutAt: undefined, box: clipped(one.box, half) });
  }

  const byPlace = (a: { box: Box }, b: { box: Box }): number => a.box.y0 - b.box.y0 || a.box.x0 - b.box.x0;
  const within = (box: Box): string => {
    const own = words.filter((one) => overlap(one.box, box) > 0.5 * areaOf(one.box)).map(({ text }) => text).join("\n");
    return own || halves.map(({ page: { letters, x, y, left, top } }) => letters.split("").filter((_, i) => left + x[i]! > box.x0 && left + x[i]! < box.x1 && top + y[i]! > box.y0 && top + y[i]! < box.y1).join("")).join("");
  };
  // Print files cut a large image into tiles, so all of them count, by points spread over the box.
  const imageShare = ({ x0, y0, x1, y1 }: Box): number => {
    const steps = Array.from({ length: POINTS }, (_, i) => (i + 0.5) / POINTS);
    const points = steps.flatMap((across) => steps.map((down) => [x0 + across * (x1 - x0), y0 + down * (y1 - y0)] as const));
    return points.filter(([x, y]) => images.some(({ box }) => x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1)).length / points.length;
  };
  return {
    number, trim,
    candidates: [
      ...pictures.sort(byPlace).map((one, i): Candidate => ({ ...one, image: imageShare(one.box), id: `P${i + 1}`, share: areaOf(one.box) / (pageArea * trims.length), text: within(one.box), paragraphs: [] })),
      ...words.sort(byPlace).map((one, i): Candidate => ({ ...one, id: `T${i + 1}`, kind: "text", share: areaOf(one.box) / (pageArea * trims.length), repeats: 0, isTaken: false })),
    ],
  };
}
