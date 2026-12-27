import type { Element } from "@xmldom/xmldom";
import type { PdfPictures } from "../tables/pdf.js";
import type { ParaInfo, ReportItem } from "../types.js";
import { areaOf, around, onTrimmed, overlap, type Layout } from "./layout.js";
import { pagesOf } from "./lists.js";
import { lettersOf, pageAt, type PageMatch, type PrintedPage } from "./print.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";
import type { Box, Graphic, Inline } from "./types.js";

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
const sizeOf = ({ ornament }: Shape): [number, number] => ornament!.split("|").slice(-3, -1).map(Number) as [number, number];

interface Run {
  from: number;
  shapes: Shape[];
}

/** The drawn shapes among the words of a paragraph, those of one drawing together. */
function runsOf({ inlines }: Pick<BookPara, "inlines">): Run[] {
  const runs: Run[] = [];
  inlines.forEach((one, i) => {
    if (one.kind !== "graphic" || one.placed || one.ornament === null) return;
    const last = runs.at(-1);
    if (last && last.from + last.shapes.length === i) last.shapes.push(one);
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

/** The shapes of a drawing as the page has them, one after another and each of its size, on the line of a letter or the next. A plain one may be among the boxes and lines of the page. */
function drawnBoxes(shapes: Shape[], drawings: Box[], plain: Box[], y: number, size: number): Box | null {
  const fits = (box: Box, shape: Shape): boolean => {
    const [width, height] = sizeOf(shape);
    return Math.abs(box.x1 - box.x0 - width) <= OFF && Math.abs(box.y1 - box.y0 - height) <= OFF;
  };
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
  const found = drawings.flatMap((_, start) => from(start) ?? []).filter((all) => all.y1 - all.y0 <= HIGH * size && all.y1 > y - HIGH * size && all.y0 < y + 2.5 * size);
  // Which of several it is no one can tell.
  return found.length === 1 ? found[0]! : null;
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
export function settleWordPictures({ paragraphs, infos, contents, upright, layout, print, match, body }: WordBook, found: readonly (PdfPictures | undefined)[], numberOf: (page: number) => number | null): { pictures: Graphic[]; report: ReportItem[] } {
  const listed = [...contents].flatMap((at) => { const text = textOf(paragraphs[at]!); return [text, ...text.split("\n")].map(lettersOf); });
  const pictures: Graphic[] = [];
  const drawnOn = new Map<PrintedPage, { boxes: Box[]; plain: Box[] }>();
  const shapesOf = (own: PrintedPage): { boxes: Box[]; plain: Box[] } => {
    const { drawings = [], rules = [] } = found[own.number - 1] ?? {};
    const known = drawnOn.get(own) ?? { boxes: drawings.map((one) => onTrimmed(one, own)), plain: rules.map((one) => onTrimmed(one, own)) };
    drawnOn.set(own, known);
    return known;
  };
  const told = { titles: [] as { page: number; text: string }[], dots: [] as number[] };
  paragraphs.forEach((para, index) => {
    if (para.isPicture || contents.has(index) || para.table !== null) return;
    const runs = runsOf(para);
    if (!runs.length || !textOf(para).trim()) return;
    const isTitle = infos[index]!.headingLevel > 0;
    const size = para.size ?? body;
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
      if (upright.has(para.story)) continue;
      const start = pageAt(print, para, Math.max(0, before.length - 1)) ?? para.page + match.offset;
      for (const at of [start, start + 1]) {
        const [page, own] = [at - match.offset, print[at]];
        if (!own || !layout.pages[page]) continue;
        const near = at === para.place?.page ? para.place.at + before.length : 0;
        const { boxes, plain } = shapesOf(own);
        const letter = placeOf(before, after, own, near);
        const box = letter === undefined ? null : drawnBoxes(shapes, boxes, plain, own.y[letter]!, size);
        if (!box) continue;
        // The foot of the letters it stands among, which may be on the line after that of the letter before.
        let nearest: number | undefined;
        for (let i = 0; i < own.letters.length; i += 1) if (own.y[i]! > box.y0 && own.y[i]! < box.y1 + size / 2 && (nearest === undefined || Math.abs(own.x[i]! - box.x0) < Math.abs(own.x[nearest]! - box.x0))) nearest = i;
        const foot = nearest === undefined ? box.y1 : own.y[nearest]!;
        const [y0, y1] = [Math.min(box.y0 - EDGE, foot - ABOVE * size), Math.max(box.y1 + EDGE, foot + BELOW * size)];
        const { id } = first!;
        const parts = { high: Math.round((100 * (y1 - y0)) / size), under: Math.round((100 * (y1 - foot)) / size) };
        pictures.push({ id, page, pages: [page], box: { x0: box.x0 - EDGE, y0, x1: box.x1 + EDGE, y1 }, file: "", isInText: true });
        put([{ kind: "graphic", id, ornament: null, inLine: parts }]);
        break;
      }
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

const wordClass = ({ high, under }: NonNullable<Shape["inLine"]>): string => `word-${high}-${under}`;

export const wordPicture = (href: string, alt: string, size: NonNullable<Shape["inLine"]>): string => `<img class="${wordClass(size)}" src="../${href}" alt="${alt}"/>`;

/** The rules for the pictures that stand in a line in `html`: as high beside its letters as in print, and as far under their foot. */
export const wordsCss = (html: string): string =>
  [...new Set([...html.matchAll(/<img class="(word-\d+-\d+)"/g)].map(([, name]) => name!))].sort().map((name) => {
    const [, high, under] = name.split("-").map(Number);
    return `img.${name} { display: inline; width: auto; max-width: 100%; height: ${high! / 100}em; margin: 0; vertical-align: -${under! / 100}em; }\n`;
  }).join("");
