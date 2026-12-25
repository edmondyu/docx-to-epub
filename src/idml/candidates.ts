import type { PdfSource } from "../tables/pdf.js";
import { areaOf, around, clipped, fromPdf, overlap, shifted } from "./layout.js";
import { lettersOf, reachOf } from "./print.js";
import type { IdmlBook } from "./read.js";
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
  /** The share of it that the PDF has as images, the rest being drawn as shapes or paper. */
  image?: number;
  /** Whether it goes on, on another page of the PDF. */
  isCut?: boolean;
}

export interface PageCandidates {
  /** The page of the PDF, counted from 1. */
  number: number;
  /** The page as it is trimmed, both of a spread. */
  trim: Box;
  candidates: Candidate[];
}

/** Shapes nearer than this, in points, are of one picture. */
const NEAR = 9;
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
const OFTEN = 3;

const isNear = (a: Box, b: Box): boolean => a.x0 - NEAR <= b.x1 && b.x0 - NEAR <= a.x1 && a.y0 - NEAR <= b.y1 && b.y0 - NEAR <= a.y1;
/** What two boxes share, of the two together. */
const likeness = (a: Box, b: Box): number => overlap(a, b) / (areaOf(a) + areaOf(b) - overlap(a, b) || 1);

interface Shape {
  box: Box;
  images: number;
  drawings: number;
  rules: number;
}

/** Joins shapes that touch or nearly do, until none is left to join. */
function joined(shapes: Shape[]): Shape[] {
  const out: Shape[] = [];
  for (const shape of shapes) {
    let own = shape;
    for (let i = out.length - 1; i >= 0; i -= 1) {
      const other = out[i]!;
      if (!isNear(own.box, other.box)) continue;
      own = { box: around(own.box, other.box), images: own.images + other.images, drawings: own.drawings + other.drawings, rules: own.rules + other.rules };
      out.splice(i, 1);
      i = out.length;
    }
    out.push(own);
  }
  return out;
}

/** The pages with a picture the build leaves out, which takes judgement. Tables are left as they are, as lines of text. */
export function pagesToJudge({ stray, skipped, paragraphs, pictures, print, match }: Pick<IdmlBook, "stray" | "skipped" | "paragraphs" | "pictures" | "print" | "match">): number[] {
  const pages = new Set(stray.map(({ number }) => number));
  for (const { number } of skipped) if (number !== null) pages.add(number);
  const uses = new Map<string, number>();
  const shapes = paragraphs.flatMap(({ inlines, page }) => inlines.flatMap((one) => (one.kind === "graphic" && !pictures.has(one.id) ? [{ page, ornament: one.ornament ?? one.id }] : [])));
  for (const { ornament } of shapes) uses.set(ornament, (uses.get(ornament) ?? 0) + 1);
  // One used over and over parts scenes or marks a list.
  for (const { page } of shapes.filter(({ ornament }) => uses.get(ornament)! < OFTEN)) {
    const number = print[page + match.offset]?.number;
    if (number) pages.add(number);
  }
  return [...pages].sort((a, b) => a - b);
}

/** How many points across and down tell what share of a box is image. */
const POINTS = 20;

/** Lists what is on a page that may be a picture, and the words around, each with a number to call it by. */
export async function pageCandidates(book: IdmlBook, source: PdfSource, number: number): Promise<PageCandidates> {
  const pdf = uprightPdf(source);
  const { print, match, layout, paragraphs } = book;
  const halves = print.flatMap((page, at) => (page.number === number ? [{ page, at, own: layout.pages[at - match.offset] }] : []));
  const { view } = halves[0]!.page;
  const found = await pdf.pictures?.(number);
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
  /** Of an image pasted into a smaller shape, which the PDF gives whole, the part that shows. */
  const pasted = layout.graphics.flatMap(({ page, box, whole }) => {
    const half = whole && halves.find(({ at }) => at === page + match.offset);
    return half ? [{ whole: clipped(shifted(whole, half.page.left, half.page.top), trim), seen: shifted(box, half.page.left, half.page.top) }] : [];
  });
  const seenOf = (box: Box): Box => pasted.find(({ whole }) => likeness(whole, box) >= SAME)?.seen ?? box;
  const shapesOf = (boxes: number[][] | undefined, kind: "images" | "drawings" | "rules"): Shape[] =>
    (boxes ?? []).map(placed).map((box) => (kind === "images" ? seenOf(box) : box)).filter(isThere).map((box) => ({ images: 0, drawings: 0, rules: 0, box: onPages(box), [kind]: 1 }));
  // A line or two by themselves part the text, and belong to no picture they come near.
  const isLine = ({ box }: Shape): boolean => Math.min(box.x1 - box.x0, box.y1 - box.y0) < THIN;
  const rules = joined(shapesOf(found?.rules, "rules").filter((one) => !isGround(one))).filter((one) => one.rules >= RULES || !isLine(one));
  const all = [...shapesOf(found?.images, "images"), ...shapesOf(found?.drawings, "drawings"), ...rules];

  // The words on the page, by the paragraphs they are of.
  const words: { box: Box; text: string; paragraphs: number[] }[] = [];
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
    const end = para.place.at + reachOf(page.letters, para.place.at, lettersOf(text));
    const [xs, ys] = [page.x.slice(para.place.at, end), page.y.slice(para.place.at, end)];
    if (!xs.length) return;
    const pad = (para.size ?? 10) * 0.6;
    const box = { x0: page.left + Math.min(...xs) - pad / 2, y0: page.top + Math.min(...ys) - pad, x1: page.left + Math.max(...xs) + pad, y1: page.top + Math.max(...ys) + pad };
    const last = words.at(-1);
    // The rows of a table are one.
    if (last && para.table !== null && paragraphs[last.paragraphs.at(-1)!]!.table === para.table) {
      last.box = around(last.box, box);
      last.text += `\n${text}`;
      last.paragraphs.push(index);
    } else words.push({ box, text, paragraphs: [index] });
  });

  const pictures: Pick<Candidate, "kind" | "box" | "repeats" | "isTaken" | "isCut">[] = [];
  const add = (one: (typeof pictures)[number]): void => {
    const same = pictures.find(({ box }) => likeness(box, one.box) >= SAME);
    if (!same) pictures.push(one);
    else if (one.repeats) Object.assign(same, { repeats: Math.max(same.repeats, one.repeats), isTaken: same.isTaken || one.isTaken });
    if (same && one.isCut) same.isCut = true;
  };
  const files = new Map<string, Set<number>>();
  // Those pasted in have no file, which makes them no more alike.
  for (const { file, page } of layout.graphics) if (file) files.set(file, (files.get(file) ?? new Set()).add(page));

  // What InDesign says was placed goes first, as it is whole there.
  for (const graphic of layout.graphics) {
    const half = halves.find(({ at }) => at === graphic.page + match.offset);
    if (!half) continue;
    const { left, top } = half.page;
    const box = onPages(clipped(shifted(graphic.box, left, top), trim));
    if (areaOf(box) > 0) add({ kind: "picture", box, repeats: files.get(graphic.file)?.size ?? 0, isTaken: book.pictures.has(graphic.id), isCut: graphic.pages.some((page) => print[page + match.offset]?.number !== number) });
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
    for (const one of pictures.filter(({ box }) => trims.every((half) => overlap(box, half) >= GROUND * areaOf(half)))) for (const half of trims) add({ ...one, box: clipped(one.box, half) });
  }

  const byPlace = (a: { box: Box }, b: { box: Box }): number => a.box.y0 - b.box.y0 || a.box.x0 - b.box.x0;
  const within = (box: Box): string => {
    const own = words.filter((one) => overlap(one.box, box) > 0.5 * areaOf(one.box)).map(({ text }) => text).join("\n");
    return own || halves.map(({ page: { letters, x, y, left, top } }) => [...letters].filter((_, i) => left + x[i]! > box.x0 && left + x[i]! < box.x1 && top + y[i]! > box.y0 && top + y[i]! < box.y1).join("")).join("");
  };
  // Print files cut a large image into tiles, so all of them count, by points spread over the box.
  const tiles = shapesOf(found?.images, "images");
  const imageShare = ({ x0, y0, x1, y1 }: Box): number => {
    const steps = Array.from({ length: POINTS }, (_, i) => (i + 0.5) / POINTS);
    const points = steps.flatMap((across) => steps.map((down) => [x0 + across * (x1 - x0), y0 + down * (y1 - y0)] as const));
    return points.filter(([x, y]) => tiles.some(({ box }) => x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1)).length / points.length;
  };
  return {
    number, trim,
    candidates: [
      ...pictures.sort(byPlace).map((one, i): Candidate => ({ ...one, image: imageShare(one.box), id: `P${i + 1}`, share: areaOf(one.box) / (pageArea * trims.length), text: within(one.box), paragraphs: [] })),
      ...words.sort(byPlace).map((one, i): Candidate => ({ ...one, id: `T${i + 1}`, kind: "text", share: areaOf(one.box) / (pageArea * trims.length), repeats: 0, isTaken: false })),
    ],
  };
}
