import JSZip from "jszip";
import type { Element } from "@xmldom/xmldom";
import { parseXml } from "../docx/xml.js";
import type { PdfSource, Raster } from "../tables/pdf.js";
import { HAS_LETTERS, lettersOf, unspaced } from "../text/letters.js";
import type { ReportItem } from "../types.js";
import { cropped } from "./capture.js";
import { append, middleOf, pagesOf } from "./lists.js";
import { child, openIdml, propertiesOf, type IdmlPackage } from "./package.js";
import { drawnAgain, runOf, type PrintedPage, type Run } from "./print.js";
import type { BookPara } from "./read.js";
import { codeName, isSignFont, signOf } from "./signs.js";
import { hiddenConditions, isUnder, textOf } from "./stories.js";
import { setOn, wholeOf, type IdmlStyles } from "./styles.js";
import type { StoryPara } from "./types.js";

// A no-break space and a soft hyphen have the codes that signs have in a font of signs, and InDesign may write either.
// Print tells which it is. Those that are signs get the private code of theirs, before anything else reads the file.

const [SPACE, HYPHEN] = ["\u00a0", "\u00ad"];
const APPLIED = /<AppliedFont[^>]*>([^<]*)<|\bAppliedFont="([^"]*)"/g;
const EITHER = /&#(?:x0*a0|0*160|x0*ad|0*173);|[\u00a0\u00ad]/gi;
/** Where the file has words, in the order `getElementsByTagName` gives them. */
const WORDS = /(<Content(?:\s[^>]*)?(?<!\/)>)([^]*?)(?=<\/Content>)|(\bResultText=")([^"]*)(?=")/g;

/** One letter of a paragraph, as far as it matters here. */
interface Unit {
  letter: string;
  /** The font of signs it is in, null where it is in one of letters. */
  font: string | null;
  /** Which of its story's letters of the two codes it is, null where it is none or in a font of letters. */
  at: number | null;
}

interface Doubt {
  story: string;
  /** Which of its story's letters of the two codes it is. */
  at: number;
  letter: string;
  font: string;
  /** The words right before and after it, none where it begins or ends its paragraph or stands beside a sign. */
  before: string;
  after: string;
  /** Whether nothing but room stands between it and those words, or the end of the paragraph. */
  isClear: boolean;
  /** Whether a tab does, which may set it further off. */
  hasTab: boolean;
  /** Whether it is right beside a letter of its font that is a sign. */
  isBeside: boolean;
  /** Whether another of its kind stands in the same gap. */
  isShared: boolean;
  /** Whether room stands on neither side of it, as in a word that may break there. */
  isWithin: boolean;
  isSign: boolean;
}

export interface Settled {
  pkg: IdmlPackage;
  idml: Uint8Array;
  /** Those that print does not show to be one or the other. */
  unsure: Doubt[];
}

/** So many letters on either side find it in print, or fewer where that finds none. */
const NEAR = [16, 6];
const LEAST = 4;
/** Print may have a letter or two for the sign itself. */
const NAMED = 2;

/** Tells the signs among such letters from what they are in other fonts. Without any, the file is as it was. */
export async function settleBlankSigns(pkg: IdmlPackage, idml: Uint8Array, styles: IdmlStyles, pdf: PdfSource, print: PrintedPage[]): Promise<Settled> {
  const written = [...pkg.stories].filter(([, xml]) => xml.search(EITHER) >= 0 && (styles.hasSignFont || [...xml.matchAll(APPLIED)].some(([, font, own]) => isSignFont((font ?? own)!.trim()))));
  if (!written.length) return { pkg, idml, unsure: [] };
  const conditions = hiddenConditions(parseXml(pkg.designmap).documentElement!);
  const doubts = written.flatMap(([id, xml]) => doubtsIn(id, xml, styles, conditions));
  if (!doubts.length) return { pkg, idml, unsure: [] };
  const seen = await inPrint(doubts, pdf, print);
  const keyOf = ({ font, letter }: Doubt): string => `${font}|${letter}`;
  const known = new Map<string, boolean>();
  for (const [doubt, isSign] of seen) known.set(keyOf(doubt), isSign && known.get(keyOf(doubt)) !== false);
  for (const doubt of doubts) {
    doubt.isSign = seen.get(doubt) ?? (known.get(keyOf(doubt)) === true || (doubt.letter === HYPHEN && doubt.isBeside));
  }
  const signs = new Map<string, Set<number>>();
  for (const { story, at, isSign } of doubts) if (isSign) signs.set(story, (signs.get(story) ?? new Set()).add(at));
  const unsure = doubts.filter((doubt) => !seen.has(doubt));
  if (!signs.size) return { pkg, idml, unsure };
  const zip = await JSZip.loadAsync(idml);
  for (const [id, own] of signs) {
    const path = `Stories/Story_${id}.xml`;
    zip.file(path, withPrivate(await zip.file(path)!.async("string"), own));
  }
  const settled = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return { pkg: await openIdml(settled), idml: settled, unsure };
}

/** A story with some of its letters of the two codes by the private ones of their signs. */
function withPrivate(xml: string, signs: ReadonlySet<number>): string {
  let at = 0;
  const own = (words: string): string => words.replace(EITHER, (one) => (signs.has(at++) ? (/a0|160|\u00a0/i.test(one) ? "\uf0a0" : "\uf0ad") : one));
  return xml.replace(WORDS, (_, open?: string, words?: string, name?: string, value?: string) => (open ?? name!) + own(words ?? value!));
}

function doubtsIn(story: string, xml: string, styles: IdmlStyles, hidden: ReadonlySet<string>): Doubt[] {
  const root = child(parseXml(xml).documentElement!, "Story");
  if (!root) return [];
  const paragraphs: Unit[][] = [];
  const open = new Map<Element, Unit[]>();
  let count = 0;
  for (const node of Array.from(root.getElementsByTagName("*"))) {
    const name = node.localName;
    if (name === "Br") {
      const { range } = around(node, hidden);
      if (range) open.delete(range);
    }
    if (name !== "Content" && name !== "TextVariableInstance") continue;
    const { range, run, isIgnored } = around(node, hidden);
    const words = (name === "Content" ? node.textContent : node.getAttribute("ResultText")) ?? "";
    if (!range || isIgnored) {
      count += words.match(EITHER)?.length ?? 0;
      continue;
    }
    const units = open.get(range) ?? [];
    if (!open.has(range)) paragraphs.push(units);
    open.set(range, units);
    const own = run ? propertiesOf(run) : new Map<string, string>();
    const font = wholeOf(setOn(styles, range), styles.of(own.get("AppliedCharacterStyle") ?? ""), own).get("AppliedFont") ?? "";
    const signs = isSignFont(font) ? font : null;
    for (const letter of words) {
      const at = letter === SPACE || letter === HYPHEN ? count++ : null;
      units.push({ letter, font: signs, at: signs === null ? null : at });
    }
  }
  return paragraphs.flatMap((units) => units.flatMap(({ at, font }, i) => (at === null || font === null ? [] : [doubtOf(story, at, font, units, i)])));
}

/** The ranges a piece of text is in, and whether it is no text that shows. */
function around(node: Element, hidden: ReadonlySet<string>): { range: Element | null; run: Element | null; isIgnored: boolean } {
  let run: Element | null = null;
  let isIgnored = false;
  for (let at = node.parentNode as Element | null; at?.nodeType === 1; at = at.parentNode as Element | null) {
    if (at.localName === "ParagraphStyleRange") return { range: at, run, isIgnored };
    if (at.localName === "CharacterStyleRange") run ??= at;
    isIgnored ||= at.localName === "Note" || at.localName === "HiddenText" || isUnder(at, hidden) || (at.localName === "Change" && at.getAttribute("ChangeType") === "DeletedText");
  }
  return { range: null, run, isIgnored };
}

/** Such a letter with what stands around it. */
function doubtOf(story: string, at: number, font: string, units: Unit[], index: number): Doubt {
  const side = (step: 1 | -1): { words: string; isClear: boolean; hasTab: boolean; isShared: boolean } => {
    let [words, isClear, hasTab, isShared] = ["", true, false, false];
    for (let i = index + step; units[i]; i += step) {
      const { letter, font: other, at: own } = units[i]!;
      if (!words && own !== null) isShared = true;
      if (!words && letter === "\t") hasTab = true;
      if (own !== null || !unspaced(letter) || letter === HYPHEN) continue;
      if (other !== null) {
        if (words) break;
        // The words past a sign still tell where it is.
        isClear = false;
        continue;
      }
      words = step > 0 ? words + unspaced(letter) : unspaced(letter) + words;
      if (words.length >= NEAR[0]!) break;
    }
    return { words, isClear, hasTab, isShared };
  };
  const [before, after] = [side(-1), side(1)];
  const near = [units[index - 1], units[index + 1]].map((one) => (one && one.at === null && unspaced(one.letter) ? one : null));
  const isBeside = near.some((one) => one?.font === font && signOf(one.letter, font) !== "");
  return { story, at, letter: units[index]!.letter, font, isSign: false, before: before.words, after: after.words, isClear: before.isClear && after.isClear, hasTab: before.hasTab || after.hasTab, isShared: before.isShared || after.isShared, isBeside, isWithin: near.every((one) => one !== null) };
}

/** A letter of the PDF with its run and the share of that it takes. */
export interface Glyph {
  run: Run;
  from: number;
  to: number;
}
export interface Page {
  number: number;
  text: string;
  glyphs: Glyph[];
  runs: Run[];
}

/** Letters of the West are about this wide beside the others. */
const NARROW = 0.55;

/** The letters of a page of the PDF and where each stands. */
export async function readPage(pdf: PdfSource, number: number): Promise<Page> {
  const { view, items } = await pdf.page(number);
  const page: Page = { number, text: "", glyphs: [], runs: [] };
  const isAgain = drawnAgain();
  for (const item of items) {
    if (isAgain(item)) continue;
    const run = runOf(item, item.transform[4]! - view[0]!, view[3]! - item.transform[5]!);
    const letters = [...item.str];
    if (HAS_LETTERS.test(item.str)) page.runs.push(run);
    const widths = letters.map((letter) => (letter > "\u2e7f" ? 1 : NARROW));
    const all = widths.reduce((sum, width) => sum + width, 0);
    let at = 0;
    letters.forEach((letter, i) => {
      const [from, to] = [at / all, (at + widths[i]!) / all];
      at += widths[i]!;
      for (const unit of unspaced(letter).split("")) {
        page.text += unit;
        page.glyphs.push({ run, from, to });
      }
    });
  }
  return page;
}

/** Whether each is a sign, for those that print has where that can be seen. */
async function inPrint(doubts: Doubt[], pdf: PdfSource, print: PrintedPage[]): Promise<Map<Doubt, boolean>> {
  const seen = new Map<Doubt, boolean>();
  const open = doubts.filter(({ before, after, isClear }) => isClear && before.length + after.length >= LEAST);
  if (!open.length) return seen;
  const places = new Map<Doubt, { page: number; near: number; spot: Spot; isCrowded: boolean }[]>();
  const numbers = [...new Set(print.flatMap(({ number }) => number))];
  for (const number of numbers) {
    const said = print.filter((one) => one.number === number).map(({ letters }) => letters).join("");
    const here = open.filter((doubt) => mayHave(said, doubt));
    if (!here.length) continue;
    const page = await readPage(pdf, number);
    for (const doubt of here) for (const [near, count] of NEAR.entries()) {
      const spots = spotsOf(page, doubt, count);
      append(places, doubt, ...spots.map((spot) => ({ page: number, near, spot, isCrowded: isCrowded(page, doubt, spot) })));
      if (spots.length) break;
    }
  }
  const drawn = inkReader(pdf);
  const told = new Map<Doubt, Set<boolean | null>>();
  // Page by page, as few pages are held at a time.
  const bestOf = new Map([...places].map(([doubt, all]) => [doubt, Math.min(...all.map(({ near }) => near))]));
  for (const number of numbers) for (const [doubt, all] of places) {
    for (const { spot, isCrowded } of all.filter((one) => one.page === number && one.near === bestOf.get(doubt))) {
      const own = told.get(doubt) ?? new Set();
      // Nothing more can settle it.
      if (own.has(null) || own.size > 1) break;
      told.set(doubt, own.add(isCrowded ? null : await isSignAt(drawn, number, doubt, spot)));
    }
  }
  // Where the same words are printed twice, both must say the same.
  for (const [doubt, [first, ...others]] of told) if (typeof first === "boolean" && !others.length) seen.set(doubt, first);
  return seen;
}

/** Whether the letters of a page may have the words around it, which takes much less than reading the page again. */
function mayHave(said: string, { before, after }: Doubt): boolean {
  return [before.slice(-NEAR.at(-1)!), after.slice(0, NEAR.at(-1))].every((words) => said.includes(lettersOf(words)));
}

/** The letter before a gap and the one after it, null where the paragraph begins or ends there. */
type Spot = [Glyph | null, Glyph | null];

/** Where the words around it stand on a page. With words on one side alone, their run must begin or end there, as in the middle of a line they are others. */
function spotsOf({ text, glyphs }: Page, { before, after }: Doubt, near: number): Spot[] {
  const [head, tail] = [before.slice(-near), after.slice(0, near)];
  const spots: Spot[] = [];
  const first = head || tail;
  for (let at = text.indexOf(first); at >= 0; at = text.indexOf(first, at + 1)) {
    if (!head) {
      if (glyphs[at - 1]?.run !== glyphs[at]!.run) spots.push([null, glyphs[at]!]);
    }
    else {
      const end = at + head.length;
      const next = tail ? text.slice(end, end + NAMED + tail.length).indexOf(tail) : 0;
      if (next >= 0 && (tail || glyphs[end]?.run !== glyphs[end - 1]!.run)) spots.push([glyphs[end - 1]!, tail ? glyphs[end + next]! : null]);
    }
  }
  return spots;
}

type Ink = "none" | "some" | "dash" | "unsure";
/** A stretch of a line, in points from the top left of its page. */
interface Stretch {
  from: number;
  to: number;
  middle: number;
  height: number;
  isDown: boolean;
}
type InkOf = (page: number, stretch: Stretch) => Promise<Ink>;

/** How far off the words a sign may stand at the end of a line, in letters, and with a tab between. */
const REACH = 1.5;
const TABBED = 4;

export const lineOf = (run: Run): { start: number; middle: number } => (run.isDown ? { start: run.y, middle: run.x } : { start: run.x, middle: run.y });

/** The stretches of the page where the sign would be: the gap in a line, or the end of one and the start of the next. */
function stretchesOf({ hasTab }: Doubt, [before, after]: Spot): { isOneLine: boolean; ends: [Stretch | null, Stretch | null] } {
  const end = before && lineOf(before.run).start + before.run.length * before.to;
  const start = after && lineOf(after.run).start + after.run.length * after.from;
  const stretch = (one: Glyph, from: number, to: number): Stretch => ({ from, to, middle: lineOf(one.run).middle, height: one.run.height, isDown: one.run.isDown });
  const isOneLine = before && after && before.run.isDown === after.run.isDown && Math.abs(lineOf(before.run).middle - lineOf(after.run).middle) < Math.max(before.run.height, after.run.height) / 2 && start! > end! - before.run.height / 2;
  const reach = hasTab ? TABBED : REACH;
  if (isOneLine) return { isOneLine, ends: [stretch(before, end!, start!), null] };
  return { isOneLine: false, ends: [before && stretch(before, end!, end! + reach * before.run.height), after && stretch(after, start! - reach * after.run.height, start!)] };
}

/** Whether other words stand where the sign at the end or the start of a line would, as those of the next column or the number of an item. */
function isCrowded({ runs }: Page, doubt: Doubt, spot: Spot): boolean {
  const { isOneLine, ends } = stretchesOf(doubt, spot);
  return !isOneLine && ends.some((one, i) => one && runs.some((run) => {
    const { start, middle } = lineOf(run);
    return run !== spot[i]!.run && run.isDown === one.isDown && Math.abs(middle - one.middle) < Math.max(run.height, one.height) / 2 && start < one.to && start + run.length > one.from;
  }));
}

/** Whether print has a sign in a gap, null where it does not tell. */
async function isSignAt(inkAt: InkOf, page: number, doubt: Doubt, spot: Spot): Promise<boolean | null> {
  const { letter, isShared, isWithin } = doubt;
  const [before, after] = spot;
  // All of one run is of one font, where the sign is not told from the letters.
  if (before && after && before.run === after.run) return null;
  const { isOneLine, ends } = stretchesOf(doubt, spot);
  const inks: Ink[] = [];
  for (const one of ends) inks.push(one ? await inkAt(page, one) : "none");
  if (inks.includes("unsure")) return null;
  // The hyphen of a word that goes on in the next line.
  if (letter === HYPHEN && isWithin && before && after && !isOneLine && inks[0] === "dash" && inks[1] === "none") return false;
  const isInked = inks.some((ink) => ink !== "none");
  return isInked && isShared ? null : isInked;
}

/** Pixels to the point. */
const SCALE = 3;
/** A pixel so far from another in any colour is not of it. */
const APART = 48;
/** So much of a stretch is a mark, and not the edge of a letter beside it. */
const MARK = 0.004;
/** Room left out beside the letters, to their height. */
const EDGE = 0.1;
/** Lines so full are of a rule or a frame. */
const FULL = 0.9;
/** With more than this off the colour of the paper, the ground is a picture. */
const GROUND = 0.8;
/** A hyphen is no higher and no longer than this, to the height of its letters. */
const DASH = { across: 0.7, high: 0.2 };

/** Tells what is drawn on a stretch of a line, whatever is under the text and beside it. */
function inkReader(pdf: PdfSource): InkOf {
  let last: { page: number; view: number[]; all: Raster; bare: Raster | null } | null = null;
  return async (page, { from, to, middle, height, isDown }) => {
    if (to - from <= 3 * EDGE * height) return "none";
    if (last?.page !== page) {
      // Let go of before the next is drawn, as they are large.
      last = null;
      last = { page, view: (await pdf.page(page)).view, all: await pdf.render(page, SCALE), bare: (await pdf.renderWithout?.(page, SCALE, "text")) ?? null };
    }
    const { all, bare } = last;
    const [a, b, c, d] = [from + EDGE * height, to - EDGE * height, middle - height / 2, middle + height / 2].map((value) => value * SCALE) as [number, number, number, number];
    const box = isDown ? { x0: c, y0: a, x1: d, y1: b } : { x0: a, y0: c, x1: b, y1: d };
    const here = cropped(all, box);
    const { width, height: rows } = here;
    const size = width * rows;
    if (!size) return "unsure";
    const cells = Array.from({ length: size }, (_, i) => i);
    const pixel = ({ data }: Raster, i: number): number[] => [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!];
    const marks = (isMark: (own: number[], i: number) => boolean): number[] => cells.filter((i) => isMark(pixel(here, i), i));
    const isApart = (one: number[], other: number[]): boolean => one.some((value, i) => Math.abs(value - other[i]!) > APART);
    const least = Math.max(4, MARK * size);
    const sized = (own: number[]): Ink => {
      const span = (values: number[]): number => Math.max(...values) - Math.min(...values) + 1;
      const [across, down] = [span(own.map((i) => i % width)), span(own.map((i) => Math.floor(i / width)))];
      const em = height * SCALE;
      return (isDown ? down : across) <= DASH.across * em && (isDown ? across : down) <= DASH.high * em ? "dash" : "some";
    };
    if (bare && bare.width === all.width && bare.height === all.height) {
      const under = cropped(bare, box);
      const own = marks((one, i) => isApart(one, pixel(under, i)));
      if (own.length >= least) return sized(own);
    }
    // What is no text there may be a sign made into a shape, a line, or a picture under it all.
    const isAtEdge = (i: number): boolean => i < width || i >= size - width || i % width === 0 || i % width === width - 1;
    const edge = cells.filter(isAtEdge).map((i) => pixel(here, i));
    const paper = [0, 1, 2].map((k) => middleOf(edge.map((one) => one[k]!)));
    const own = marks((one) => isApart(one, paper));
    if (own.length < least) return "none";
    const [inRow, inColumn] = [new Array<number>(rows).fill(0), new Array<number>(width).fill(0)];
    for (const i of own) {
      inRow[Math.floor(i / width)]! += 1;
      inColumn[i % width]! += 1;
    }
    const rest = own.filter((i) => inRow[Math.floor(i / width)]! < FULL * width && inColumn[i % width]! < FULL * rows);
    if (rest.length < least) return "none";
    return own.length > GROUND * size || rest.some(isAtEdge) ? "unsure" : sized(rest);
  };
}

const TOLD = 6;

/** Tells of those that print did not settle, each by its page and the words beside it, but for those of text the book has not. */
export function unsureSignItems(unsure: Doubt[], paragraphs: BookPara[], notes: StoryPara[], numberOf: (page: number) => number | null): ReportItem[] {
  const rows = unsure.flatMap(({ story, letter, font, before, after, isSign }) => {
    const [head, tail] = [before.slice(-TOLD), after.slice(0, TOLD)];
    const isOwn = (isEnough: (words: string[], text: string) => boolean) => (para: StoryPara): boolean => {
      const text = unspaced(textOf(para));
      return para.story === story && (head || tail ? isEnough([head, tail].filter(Boolean), text) : !/[\p{L}\p{N}]/u.test(text));
    };
    // The paragraph may have been parted there since.
    const ways = [isOwn((words, text) => words.every((one) => text.includes(one))), isOwn((words, text) => words.some((one) => text.includes(one)))];
    const own = ways.map((way) => paragraphs.find(way)).find((one) => one !== undefined);
    const isNote = !own && ways.some((way) => notes.some(way));
    if (!own && !isNote && (head || tail)) return [];
    const page = own ? numberOf(own.page) : null;
    const sign = signOf(String.fromCodePoint(0xf000 + letter.codePointAt(0)!), font);
    const name = `${sign ? ` ${sign}` : ""}（${font} ${codeName(letter)}）`;
    const where = head ? `「${head}」後面` : tail ? `「${tail}」前面` : "只有符號的一行";
    return [{ page, text: `${isNote ? "註釋" : `PDF 第 ${page ?? "?"} 頁`}：${where}${isSign ? `的符號${name}是按同類符號補上` : `可能欠一個符號${name}`}` }];
  });
  if (!rows.length) return [];
  return [{
    level: "yellow", code: "signs-unsure", message: `有 ${rows.length} 個符號字型的字元未能在 PDF 確認是符號還是空格，請對照 PDF`,
    detail: rows.map(({ text }) => text).join("\n"),
    pages: pagesOf(rows.flatMap(({ page }) => page ?? [])),
  }];
}
