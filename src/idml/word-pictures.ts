import type { Element } from "@xmldom/xmldom";
import type { PdfPictures } from "../tables/pdf.js";
import type { ParaInfo, ReportItem } from "../types.js";
import { areaOf, around, onTrimmed, overlap, type Layout } from "./layout.js";
import { pagesOf } from "./lists.js";
import { lettersOf, pageAt, type PageMatch, type PrintedPage } from "./print.js";
import type { BookPara } from "./read.js";
import { notesOf, textOf } from "./stories.js";
import type { Box, Graphic, Inline, StoryPara } from "./types.js";

type Shape = Extract<Inline, { kind: "graphic" }>;

/** A dot before a line is no larger than this beside its letters, and as wide as it is high but for this. */
const DOT = 0.7;
const DOT_OFF = 0.15;
/** What stands in for a letter is no higher than this, in the letters around it. */
const HIGH = 1.6;
/** How far the sizes in the two files may differ, one of them in whole points. */
const OFF = 1.1;
/** What a line of letters takes above its foot and below it. */
const ABOVE = 0.86;
const BELOW = 0.14;
const EDGE = 0.3;
/** So many letters tell a place in print. */
const NEAR = 6;
/** A title with fewer letters left may be that of several. */
const TITLE_MIN = 3;

const DOTS = { round: "•", square: "■", diamond: "◆" };

const pairOf = (value: string | null): [number, number] => {
  const [x = 0, y = 0] = (value ?? "").split(" ").map(Number);
  return [x, y];
};

/** The sign for a plain filled shape that may stand before a line of a list, null for any other. */
export function dotOf(shape: Element): string | null {
  const paths = shape.getElementsByTagName("GeometryPathType");
  if (paths.length !== 1) return null;
  const points = Array.from(paths[0]!.getElementsByTagName("PathPointType"), (point) => {
    const [at, from, to] = ["Anchor", "LeftDirection", "RightDirection"].map((name) => (point.hasAttribute(name) ? pairOf(point.getAttribute(name)) : pairOf(point.getAttribute("Anchor")))) as [[number, number], [number, number], [number, number]];
    return { at, isCurved: [from, to].some(([x, y]) => Math.hypot(x - at[0], y - at[1]) > 0.01) };
  });
  const [xs, ys] = [points.map(({ at }) => at[0]), points.map(({ at }) => at[1])];
  const [width, height] = [xs, ys].map((all) => Math.max(...all) - Math.min(...all)) as [number, number];
  if (points.length < 4 || !(width > 0) || Math.abs(width - height) > DOT_OFF * Math.max(width, height)) return null;
  if (points.filter(({ isCurved }) => isCurved).length >= points.length - 1) {
    const [x, y] = [Math.min(...xs) + width / 2, Math.min(...ys) + height / 2];
    // Every point of a round one is as far from its middle.
    return points.every(({ at }) => Math.abs(Math.hypot(at[0] - x, at[1] - y) - width / 2) <= DOT_OFF * width) ? DOTS.round : null;
  }
  if (points.some(({ isCurved }) => isCurved)) return null;
  const corners = points.filter(({ at }, i) => !points.slice(0, i).some((one) => Math.hypot(one.at[0] - at[0], one.at[1] - at[1]) < 0.01));
  if (corners.length !== 4) return null;
  const area = Math.abs(corners.reduce((sum, { at: [x, y] }, i) => sum + x * corners[(i + 1) % 4]!.at[1] - corners[(i + 1) % 4]!.at[0] * y, 0)) / 2 / (width * height);
  return area > 0.95 ? DOTS.square : Math.abs(area - 0.5) < 0.05 ? DOTS.diamond : null;
}

/** How large the shape was read to be, in whole points. */
const sizeOf = ({ ornament, placed }: Shape): [number, number] => placed ? [placed.width, placed.height] : ornament!.split("|").slice(-3, -1).map(Number) as [number, number];

interface Run {
  from: number;
  shapes: Shape[];
}

/** The shapes drawn among the words of a paragraph, those of one drawing together, and each file placed there that is no larger than a letter. */
function runsOf({ inlines }: Pick<BookPara, "inlines">, size: number): Run[] {
  const runs: Run[] = [];
  inlines.forEach((one, i) => {
    if (one.kind !== "graphic" || (one.placed ? !one.placed.file || Math.max(one.placed.width, one.placed.height) > HIGH * size : one.ornament === null)) return;
    const last = runs.at(-1);
    if (last && !one.placed && !last.shapes[0]!.placed && last.from + last.shapes.length === i) last.shapes.push(one);
    else runs.push({ from: i, shapes: [one] });
  });
  return runs;
}

/** Where the letter right before some shapes is printed, or the one after them where none is, the nearest to where it should be. */
function placeOf(before: string, after: string, { letters }: PrintedPage, near: number): number | undefined {
  const [said, by] = before ? [before.slice(-NEAR), Math.min(NEAR, before.length) - 1] : [after.slice(0, NEAR), 0];
  const out: number[] = [];
  for (let at = letters.indexOf(said); said && at >= 0; at = letters.indexOf(said, at + 1)) out.push(at + by);
  return out.sort((a, b) => Math.abs(a - near) - Math.abs(b - near))[0];
}

const fits = (box: Box, shape: Shape): boolean => {
  const [width, height] = sizeOf(shape);
  return Math.abs(box.x1 - box.x0 - width) <= OFF && Math.abs(box.y1 - box.y0 - height) <= OFF;
};

/** The shapes of a drawing as the page has them, one after another and each of its size, on the line of a letter or the next. A plain one may be among the boxes and lines of the page. */
function drawnBoxes(shapes: Shape[], drawings: Box[], plain: Box[], isThere: (box: Box) => boolean, size: number): Box | null {
  const from = (start: number): Box | null => {
    let at = start;
    let all = drawings[start]!;
    for (const shape of shapes) {
      const near = { x0: all.x0 - size, y0: all.y0 - size / 2, x1: all.x1 + size, y1: all.y1 + size / 2 };
      const next = drawings[at];
      const isNext = next !== undefined && fits(next, shape);
      const own = isNext ? next : at > start ? plain.find((box) => fits(box, shape) && overlap(box, near) > 0.9 * areaOf(box)) : undefined;
      if (!own) return null;
      if (isNext) at += 1;
      all = around(all, own);
    }
    return all;
  };
  const found = drawings.flatMap((_, start) => from(start) ?? []).filter((all) => all.y1 - all.y0 <= HIGH * size && isThere(all));
  // Which of several it is no one can tell.
  return found.length === 1 ? found[0]! : null;
}

/** The place of a file among the words, which may be drawn in many parts: all that is there, where that is as large as the file. */
function fileBox(shape: Shape, drawings: Box[], isThere: (box: Box) => boolean): Box | null {
  const own = drawings.filter(isThere);
  if (!own.length) return null;
  const all = own.reduce(around);
  return fits(all, shape) ? all : null;
}

/** Whether a box is in the line of a letter or the next, or, where text runs down, in its column between it and the letter after it. */
function thereBy({ letters, x, y }: PrintedPage, at: number, isBefore: boolean, size: number, isDown: boolean): (box: Box) => boolean {
  if (!isDown) return (box) => box.y1 > y[at]! - HIGH * size && box.y0 < y[at]! + 2.5 * size;
  const [from, to] = isBefore ? [at, at + 1] : [at - 1, at];
  const next = to < letters.length && Math.abs(x[to]! - x[at]!) < size && y[to]! > y[at]! - size ? y[to]! : Infinity;
  const first = from >= 0 && Math.abs(x[from]! - x[at]!) < size ? y[from]! : -Infinity;
  return (box) => Math.abs((box.x0 + box.x1) / 2 - x[at]!) < size / 2 && box.y0 > first && box.y1 < next + size / 2;
}

/** The letters that the printed list of contents has where a title has a drawing, null where it does not say. */
function listedLetters(before: string, after: string, listed: string[]): string | null {
  if (before.length + after.length < TITLE_MIN) return null;
  // Its letters alone, which none of a pattern's signs are among, and all of the entry but its number and that of its page.
  const entry = (own: string): RegExp => new RegExp(`^(?:第?[\\d〇零一二三四五六七八九十百]{1,5}[章課回話幕]?)?${own}(?:\\d{1,3}|[ivxl]{1,7})?$`, "iu");
  // One listed as it is without the drawing lacks nothing.
  if (listed.some((line) => entry(before + after).test(line))) return null;
  const pattern = entry(`${before}(\\p{L}{1,2})${after}`);
  const found = new Set(listed.flatMap((line) => pattern.exec(line)?.[1] ?? []));
  return found.size === 1 ? [...found][0]! : null;
}

export interface WordBook {
  paragraphs: BookPara[];
  notes: ReadonlyMap<string, StoryPara[]>;
  infos: Pick<ParaInfo, "headingLevel">[];
  contents: ReadonlySet<number>;
  upright: ReadonlySet<string>;
  layout: Layout;
  print: PrintedPage[];
  match: PageMatch;
  body: number;
}

/**
 * Settles the small drawings that stand among words, as letters that a font did not have: in a title they are the letters that the printed list of contents has there,
 * before a line the sign of a list, and else a picture that stands in the line, cut out of print where it is drawn just once. The rest are left to be told of.
 */
export function settleWordPictures({ paragraphs, notes, infos, contents, upright, layout, print, match, body }: WordBook, found: readonly (PdfPictures | undefined)[], numberOf: (page: number) => number | null): { pictures: Graphic[]; report: ReportItem[] } {
  const listed = [...contents].flatMap((at) => { const text = textOf(paragraphs[at]!); return [text, ...text.split("\n")].map(lettersOf); });
  const pictures: Graphic[] = [];
  const drawnOn = new Map<PrintedPage, { boxes: Box[]; plain: Box[]; images: Box[] }>();
  const shapesOf = (own: PrintedPage): { boxes: Box[]; plain: Box[]; images: Box[] } => {
    const { drawings = [], rules = [], images = [] } = found[own.number - 1] ?? {};
    const known = drawnOn.get(own) ?? { boxes: drawings.map((one) => onTrimmed(one, own)), plain: rules.map((one) => onTrimmed(one, own)), images: images.map((one) => onTrimmed(one, own)) };
    drawnOn.set(own, known);
    return known;
  };
  const told = { titles: [] as { page: number; text: string }[], dots: [] as number[] };
  type Words = Pick<StoryPara, "inlines" | "look" | "story" | "size"> & Pick<BookPara, "page"> & Partial<Pick<BookPara, "place">>;
  const settle = (para: Words, isTitle: boolean): void => {
    const size = para.size ?? body;
    const runs = runsOf(para, size);
    if (!runs.length || !textOf(para).trim()) return;
    const isDown = upright.has(para.story);
    // From the last, so that those before it stay where they are.
    for (const { from, shapes } of runs.reverse()) {
      const end = from + shapes.length;
      const [head, tail] = [textOf({ inlines: para.inlines.slice(0, from) }), textOf({ inlines: para.inlines.slice(end) })];
      const [before, after] = [lettersOf(head), lettersOf(tail)];
      const put = (one: Inline[]): void => void para.inlines.splice(from, shapes.length, ...one);
      const letters = isTitle && Math.max(...shapes.map((one) => sizeOf(one)[1])) <= HIGH * size ? listedLetters(before, after, listed) : null;
      const beside = [...para.inlines.slice(0, from).reverse(), ...para.inlines.slice(end)].find((one) => one.kind === "text");
      if (letters && beside?.kind === "text") {
        put([{ kind: "text", text: letters, marks: beside.marks, isAuto: true }]);
        told.titles.push({ page: numberOf(para.page) ?? 0, text: textOf(para).trim().replace(/\s+/g, " ") });
        continue;
      }
      const [first] = shapes;
      if (!head.trim() && !isTitle && first!.dot && shapes.length === 1 && Math.max(...sizeOf(first!)) <= DOT * size && !para.look.mark) {
        put([]);
        para.look = { ...para.look, mark: { kind: "bullet", text: first!.dot, format: "", level: 1, startAt: 1, isContinued: false, list: "" } };
        told.dots.push(numberOf(para.page) ?? 0);
        continue;
      }
      const start = (para.place && pageAt(print, { ...para, place: para.place }, Math.max(0, before.length - 1))) ?? para.page + match.offset;
      for (const at of [start, start + 1]) {
        const [page, own] = [at - match.offset, print[at]];
        if (!own || !layout.pages[page]) continue;
        const near = at === para.place?.page ? para.place.at + before.length : 0;
        const { boxes, plain, images } = shapesOf(own);
        const letter = placeOf(before, after, own, near);
        if (letter === undefined) continue;
        const isThere = thereBy(own, letter, before !== "", size, isDown);
        // A file is right by the letter, with nothing of the page beside it.
        const isBeside = (box: Box): boolean => isThere(box) && box.y1 - box.y0 <= HIGH * size && (isDown || (Math.abs(box.y1 - own.y[letter]!) < size && (before ? (box.x0 + box.x1) / 2 > own.x[letter]! && box.x0 < own.x[letter]! + 3 * size : (box.x0 + box.x1) / 2 < own.x[letter]! && box.x1 > own.x[letter]! - 2 * size)));
        const box = first!.placed ? fileBox(first!, [...boxes, ...plain, ...images], isBeside) : drawnBoxes(shapes, boxes, plain, isThere, size);
        if (!box) continue;
        // The foot of the letters it stands among, which may be on the line after that of the letter before.
        let nearest: number | undefined;
        for (let i = 0; i < own.letters.length; i += 1) if (own.y[i]! > box.y0 && own.y[i]! < box.y1 + size / 2 && (nearest === undefined || Math.abs(own.x[i]! - box.x0) < Math.abs(own.x[nearest]! - box.x0))) nearest = i;
        // In a column it is in the middle of its line, once that runs across.
        const foot = isDown ? (box.y0 + box.y1) / 2 + ((ABOVE - BELOW) / 2) * size : nearest === undefined ? box.y1 : own.y[nearest]!;
        const [y0, y1] = isDown ? [box.y0 - EDGE, box.y1 + EDGE] : [Math.min(box.y0 - EDGE, foot - ABOVE * size), Math.max(box.y1 + EDGE, foot + BELOW * size)];
        const { id } = first!;
        const parts = { high: Math.round((100 * (y1 - y0)) / size), under: Math.round((100 * (y1 - foot)) / size) };
        pictures.push({ id, page, pages: [page], box: { x0: box.x0 - EDGE, y0, x1: box.x1 + EDGE, y1 }, file: "", isInText: true, isLetter: true });
        put([{ kind: "graphic", id, ornament: null, inLine: parts }]);
        break;
      }
    }
  };
  paragraphs.forEach((para, index) => {
    if (!para.isPicture && !contents.has(index) && para.table === null) settle(para, infos[index]!.headingLevel > 0);
    // A note is at the foot of the page its mark is on, or goes on over it.
    for (const own of notesOf(para).flatMap((id) => notes.get(id) ?? [])) {
      const words: Words = { inlines: own.inlines, look: own.look, story: para.story, size: own.size, page: para.page };
      settle(words, false);
    }
  });
  return {
    pictures,
    report: [
      ...(told.titles.length ? [{ level: "yellow" as const, code: "title-letters-restored", message: `有 ${told.titles.length} 個標題的字在 INDD 是小圖，已按印刷目次補上文字，請核對`, detail: told.titles.map(({ page, text }) => `PDF 第 ${page} 頁：${text}`).join("\n"), pages: pagesOf(told.titles.map(({ page }) => page)) }] : []),
      ...(told.dots.length ? [{ level: "green" as const, code: "drawn-dots", message: `有 ${told.dots.length} 段開首的小圖形已轉成清單符號`, pages: pagesOf(told.dots) }] : []),
    ],
  };
}

const wordClass = ({ high, under }: NonNullable<Shape["inLine"]>): string => `word-${high}-${under < 0 ? `m${-under}` : under}`;

export const wordPicture = (href: string, alt: string, size: NonNullable<Shape["inLine"]>): string => `<img class="${wordClass(size)}" src="../${href}" alt="${alt}"/>`;

/** The rules for the pictures that stand in a line in `html`: as high beside its letters as in print, and as far under their foot. */
export const wordsCss = (html: string): string =>
  [...new Set([...html.matchAll(/<img class="(word-\d+-(?:m)?\d+)"/g)].map(([, name]) => name!))].sort().map((name) => {
    const [, high, below] = name.split("-");
    const under = Number(below!.replace("m", "-"));
    return `img.${name} { display: inline; width: auto; max-width: 100%; height: ${Number(high) / 100}em; margin: 0; vertical-align: ${-under / 100}em; }\n`;
  }).join("");
