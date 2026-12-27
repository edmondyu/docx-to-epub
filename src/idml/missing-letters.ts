import type { PdfSource, Raster } from "../tables/pdf.js";
import { HAS_LETTERS, unspaced } from "../text/letters.js";
import type { ReportItem } from "../types.js";
import { lineOf, readPage, type Glyph, type Page } from "./blank-signs.js";
import { cropped, scaled } from "./capture.js";
import { middleOf, pagesOf } from "./lists.js";
import type { PrintedPage } from "./print.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";
import type { Box, LeftOut } from "./types.js";

// A font that lacks a letter prints an empty box for it, and what the file has there means nothing to a reader.
// Only the signs and Latin letters that nobody writes among Chinese by themselves are looked at, and only a box that print shows is left out.

/** Such letters, alone: wide ones, and the signs of code. */
const ODD = /(?<![\uff10-\uff5e\\^`{}|~])[\uff20-\uff3a\uff3c\uff3e-\uff5a\\^`](?![\uff10-\uff5e\\^`{}|~])/g;
/** So few of them may be all of a paragraph. */
const ALONE = /^[\uff20-\uff3a\uff3c\uff3e-\uff5a\\^`]{1,4}$/;
/** So many letters on either side find it in print. */
const NEAR = 8;
const LEAST = 4;
/** Print may name the box in so many letters. */
const NAMED = 2;
/** Pixels to the point. */
const SCALE = 4;
const APART = 96;
/** A box is so large to its letters, and each side of it drawn for this much. */
const LARGE = 0.35;
const DRAWN = 0.9;
/** Of what is within its sides, so little is nothing. */
const NOTHING = 0.01;
/** The lines of a cross are this near the way from corner to corner, of the width, and are looked for in so many steps. */
const CROSS = 0.2;
const STEPS = 10;

interface Found {
  number: number;
  before: Glyph | null;
  after: Glyph | null;
}

/** Where the letters on both sides of one stand next to each other in print; with none on one side, its paragraph begins or ends there. */
function spotOf({ number, text, glyphs }: Page, before: string, after: string): Found | null {
  const spots: Found[] = [];
  const first = before || after;
  for (let at = text.indexOf(first); at >= 0; at = text.indexOf(first, at + 1)) {
    const end = at + before.length;
    const gap = before && after ? text.slice(end, end + NAMED + after.length).indexOf(after) : 0;
    if (gap >= 0) spots.push({ number, before: before ? glyphs[end - 1]! : null, after: after ? glyphs[end + gap]! : null });
  }
  return spots.length === 1 ? spots[0]! : null;
}

/** The boxes of a line of its own that is as long and has no letter print can name, null where there is none or more than one. */
function lineAlone(pages: Page[], length: number): { number: number; boxes: Stretch[] } | null {
  const found = pages.flatMap(({ number, glyphs }) => [...new Set(glyphs.map(({ run }) => run))].filter(({ text, isDown }) => !isDown && [...unspaced(text)].length === length && !HAS_LETTERS.test(text) && /^[\ufffd\p{C}]+$/u.test(unspaced(text))).map((run) => ({ number, run })));
  const [one, ...more] = found;
  if (!one || more.length) return null;
  const { run: { x, y, length: width, height: em } } = one;
  return { number: one.number, boxes: Array.from({ length }, (_, i) => ({ x0: x + (i * width) / length, x1: x + ((i + 1) * width) / length, y0: y - 0.65 * em, y1: y + 0.65 * em, em })) };
}

type Stretch = Box & { em: number };
/** The stretches of the line where it would be drawn, from the end of what is before it and up to the start of what is after it. */
function stretchesOf({ before, after }: Found): Stretch[] {
  const boxOn = ({ run }: Glyph, from: number, to: number): Stretch => {
    const [{ middle }, em] = [lineOf(run), run.height];
    const [a, b] = [middle - 0.65 * em, middle + 0.65 * em];
    return run.isDown ? { x0: a, y0: from, x1: b, y1: to, em } : { x0: from, y0: a, x1: to, y1: b, em };
  };
  const end = before && lineOf(before.run).start + before.run.length * before.to;
  const start = after && lineOf(after.run).start + after.run.length * after.from;
  if (before && after && before.run.isDown === after.run.isDown && Math.abs(lineOf(before.run).middle - lineOf(after.run).middle) < before.run.height / 2 && start! > end!) return [boxOn(before, end!, start!)];
  return [...(before ? [boxOn(before, end!, end! + 1.2 * before.run.height)] : []), ...(after ? [boxOn(after, start! - 1.2 * after.run.height, start!)] : [])];
}

/** Whether all that is drawn is one upright box with nothing in it, or crossed out. One side may be under a picture beside it, where so much is allowed. */
function isEmptyBox({ data, width, height }: Raster, em: number, hidden = 0): boolean {
  const shade = (i: number): number => data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!;
  const paper = middleOf(Array.from({ length: width }, (_, x) => shade(x)));
  const isInk = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && Math.abs(shade(y * width + x) - paper) > APART;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -1, -1];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (isInk(x, y)) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  const [across, down] = [x1 - x0 + 1, y1 - y0 + 1];
  if (across < LARGE * em * SCALE || down < LARGE * em * SCALE) return false;
  /** How much of a side has ink on it or right within it. */
  const side = (length: number, at: (i: number, inward: number) => boolean): number => Array.from({ length }, (_, i) => at(i, 0) || at(i, 1)).filter(Boolean).length / length;
  const sides = [side(across, (i, by) => isInk(x0 + i, y0 + by)), side(across, (i, by) => isInk(x0 + i, y1 - by)), side(down, (i, by) => isInk(x0 + by, y0 + i)), side(down, (i, by) => isInk(x1 - by, y0 + i))];
  if (sides.filter((one) => one < DRAWN).length > hidden) return false;
  // Within its sides, however thick these are, there is nothing, or a cross from corner to corner. Any other stroke is of a letter in a box.
  const [left, top] = [x0, y0];
  const across1 = (y: number): number => Array.from({ length: across }, (_, i) => isInk(left + i, y)).filter(Boolean).length / across;
  const down1 = (x: number): number => Array.from({ length: down }, (_, i) => isInk(x, top + i)).filter(Boolean).length / down;
  while (y0 < y1 && across1(y0) >= DRAWN) y0 += 1;
  while (y1 > y0 && across1(y1) >= DRAWN) y1 -= 1;
  while (x0 < x1 && down1(x0) >= DRAWN) x0 += 1;
  while (x1 > x0 && down1(x1) >= DRAWN) x1 -= 1;
  // The edge of a side is drawn paler.
  [x0, y0, x1, y1] = [x0 + 1, y0 + 1, x1 - 1, y1 - 1];
  const [wide, high] = [x1 - x0, y1 - y0];
  if (wide < 4 || high < 4) return false;
  const marks: [number, number][] = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) if (isInk(x, y)) marks.push([(x - x0) / wide, (y - y0) / high]);
  if (marks.length <= NOTHING * wide * high) return true;
  /** How much of the way from one corner to the other some marks are on. */
  const along = (isOn: (x: number, y: number) => boolean): number => new Set(marks.filter(([x, y]) => isOn(x, y)).map(([x]) => Math.min(STEPS - 1, Math.floor(x * STEPS)))).size / STEPS;
  const isFalling = (x: number, y: number): boolean => Math.abs(x - y) <= CROSS;
  const isRising = (x: number, y: number): boolean => Math.abs(x + y - 1) <= CROSS;
  return marks.every(([x, y]) => isFalling(x, y) || isRising(x, y)) && along(isFalling) >= DRAWN && along(isRising) >= DRAWN;
}

const shown = (text: string): string => text.replace(/\s+/g, " ");

/** Takes the letters out of the text that print has an empty box for, and tells of each. */
export async function dropMissingLetters(paragraphs: BookPara[], pdf: PdfSource, { print, offset }: { print: PrintedPage[]; offset: number }, nameOf: (page: number) => string): Promise<{ leftOut: LeftOut[]; report: ReportItem[] }> {
  const pages = new Map<number, Page>();
  const odd: { para: BookPara; index: number; letter: string; text: string; spot: Found }[] = [];
  for (const para of paragraphs) {
    const text = textOf(para);
    for (const { index, 0: letter } of text.matchAll(ODD)) {
      const [before, after] = [unspaced(text.slice(0, index)).slice(-NEAR), unspaced(text.slice(index + 1)).slice(0, NEAR)];
      if (before.length + after.length < LEAST) continue;
      const at = para.place?.page ?? para.page + offset;
      const numbers = [...new Set([at, at + 1].flatMap((one) => print[one]?.number ?? []))];
      const found: Found[] = [];
      for (const number of numbers) {
        const page = pages.get(number) ?? await readPage(pdf, number);
        pages.set(number, page);
        const spot = spotOf(page, before, after);
        if (spot) found.push(spot);
      }
      if (found.length === 1) odd.push({ para, index, letter, text, spot: found[0]! });
    }
  }
  // The letters of a whole paragraph have none beside them to find them by.
  const lines: { para: BookPara; text: string; number: number; boxes: Stretch[] }[] = [];
  for (const para of paragraphs) {
    const text = unspaced(textOf(para)) && textOf(para).replace(/\s/g, "");
    if (para.place || !ALONE.test(text)) continue;
    const at = para.page + offset;
    const beside: Page[] = [];
    for (const number of new Set([at, at + 1].flatMap((one) => print[one]?.number ?? []))) {
      const page = pages.get(number) ?? await readPage(pdf, number);
      pages.set(number, page);
      beside.push(page);
    }
    const line = lineAlone(beside, [...text].length);
    if (line) lines.push({ para, text, ...line });
  }
  // Each page is drawn once, and let go of before the next, as they are large.
  const empty = new Set<(typeof odd)[number]>();
  const gone = new Set<(typeof lines)[number]>();
  const isEmptyAt = (all: Raster, { em, ...box }: Stretch, hidden = 0): boolean => {
    const here = cropped(all, scaled(box, SCALE));
    return here.width > 0 && here.height > 0 && isEmptyBox(here, em, hidden);
  };
  for (const number of pagesOf([...odd.map(({ spot }) => spot.number), ...lines.map((one) => one.number)])) {
    const all = await pdf.render(number, SCALE);
    for (const one of odd.filter(({ spot }) => spot.number === number)) {
      if (stretchesOf(one.spot).some((box) => isEmptyAt(all, box))) empty.add(one);
    }
    for (const one of lines) if (one.number === number && one.boxes.every((box) => isEmptyAt(all, box, 1))) gone.add(one);
  }
  const leftOut: LeftOut[] = [];
  const told: { number: number; text: string }[] = [];
  // From the last on, so that the places of the others hold.
  for (const { para, index, letter, text, spot: { number } } of odd.filter((one) => empty.has(one)).reverse()) {
    if (!without(para, index)) continue;
    leftOut.unshift({ reason: "no-glyph", text: letter, page: nameOf(para.page) });
    told.unshift({ number, text: `PDF 第 ${number} 頁：「${shown(text.slice(0, index)).slice(-NEAR)}〔${letter}〕${shown(text.slice(index + 1)).slice(0, NEAR)}」` });
  }
  for (const { para, text, number } of gone) {
    leftOut.push({ reason: "no-glyph", text, page: nameOf(para.page) });
    told.push({ number, text: `PDF 第 ${number} 頁：〔${text}〕自成一行` });
    para.inlines = para.inlines.filter(({ kind }) => kind !== "text");
    if (para.inlines.every(({ kind }) => kind === "break")) para.inlines = [];
  }
  if (!told.length) return { leftOut, report: [] };
  told.sort((a, b) => a.number - b.number);
  return { leftOut, report: [{
    level: "yellow", code: "letters-missing", message: `有 ${told.length} 個字在 PDF 印成空白方格（字型沒有這個字），沒有放入 EPUB，請核對原來是甚麼字`,
    detail: told.map((one) => one.text).join("\n"), pages: pagesOf(told.map(({ number }) => number)),
  }] };
}

/** Takes one letter out of a paragraph, false where it is not in a run of text. */
function without(para: BookPara, index: number): boolean {
  let from = 0;
  for (const [i, one] of para.inlines.entries()) {
    const { length } = textOf({ inlines: [one] });
    if (index < from + length) {
      if (one.kind !== "text") return false;
      const text = one.text.slice(0, index - from) + one.text.slice(index - from + 1);
      para.inlines = para.inlines.flatMap((own, at) => (at !== i ? [own] : text ? [{ ...one, text }] : []));
      if (para.tab !== undefined && para.tab > index) para.tab -= 1;
      if (para.columnsAt) para.columnsAt = para.columnsAt.map((at) => (at > index ? at - 1 : at));
      return true;
    }
    from += length;
  }
  return false;
}
