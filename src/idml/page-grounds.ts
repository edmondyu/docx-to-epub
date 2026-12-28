import type { PdfSource, PdfPictures, Raster } from "../tables/pdf.js";
import type { ParaInfo, ReportItem } from "../types.js";
import { cropped, scaled, withoutText } from "./capture.js";
import { TITLE_CHARS, sortedLetters } from "./headings.js";
import { areaOf, fromPdf, holds, shifted, type Layout } from "./layout.js";
import { append, middleOf, pagesOf } from "./lists.js";
import { EDGE, drawnAgain, heightOf, lettersOf, type PrintedPage } from "./print.js";
import type { BookPara } from "./read.js";
import type { Box } from "./types.js";
import { PLAIN_LOOK } from "./looks.js";
import { PLAIN } from "./marks.js";
import { textOf } from "./stories.js";
import { DEEPEST } from "./title-groups.js";

/** What takes this much of a page may be its ground, in one piece or in many. */
const WHOLE = 0.9;
/** So far within the edge of a page, in points, its ground is told, which is of one colour when nearly all of it differs no more than this. */
const IN = 4;
const SAME = 6;
const NEARLY_ALL = 0.9;
/** No channel of paper is under this, and dark letters are read on nothing darker than that. */
const PAPER = 250;
const LIGHT = 150;
/** Half a pixel to the point tells a ground. */
const SCALE = 0.5;
/** A banner is this many times as large as the text. */
const LARGE = 1.5;
/** A page with a paragraph this long has text. */
const TEXT = 40;
/** A letter and its place in print are no further apart than this, in points. */
const NEAR = 1;
/** So many small titles are set alike, and this much larger than the text. */
const ALIKE = 3;
const LARGER = 1.05;
/** So many lines at most are said under a banner. */
const UNDER = 2;

/** The light colour a page is on from edge to edge, null for paper and for a picture. */
export function tintOf({ data, width, height }: Raster, within: number, darkest = LIGHT): number[] | null {
  const edges: number[] = [];
  for (let x = within; x < width - within; x += 1) edges.push(within * width + x, (height - 1 - within) * width + x);
  for (let y = within; y < height - within; y += 1) edges.push(y * width + within, y * width + width - 1 - within);
  if (!edges.length) return null;
  const usual = [0, 1, 2].map((c) => middleOf(edges.map((i) => data[i * 4 + c]!)));
  if (Math.min(...usual) >= PAPER || Math.min(...usual) < darkest) return null;
  return edges.filter((i) => usual.every((value, c) => Math.abs(data[i * 4 + c]! - value) <= SAME)).length >= NEARLY_ALL * edges.length ? usual : null;
}

/** So many places at each edge of a page tell whether anything is drawn along them, and this share of them has something where the page is on a ground. */
const PLACES = 20;
const MOST = 0.8;

/** Whether some boxes are along the edges of a page, as a ground is, while tables and pictures may be as large in all and leave them bare. */
function isAlongEdges(boxes: Box[], { x0, y0, x1, y1 }: Box): boolean {
  const steps = Array.from({ length: PLACES }, (_, i) => (i + 0.5) / PLACES);
  const [across, down] = [steps.map((step) => x0 + step * (x1 - x0)), steps.map((step) => y0 + step * (y1 - y0))];
  const places = [...across.flatMap((x) => [[x, y0 + IN], [x, y1 - IN]]), ...down.flatMap((y) => [[x0 + IN, y], [x1 - IN, y]])];
  return places.filter(([x, y]) => boxes.some((box) => holds(box, x!, y!))).length >= MOST * places.length;
}

/** The pages of the InDesign file that print has on a light ground from edge to edge, but for those with no text, each with which of the grounds of the book it is. */
export type Tinted = ReadonlyMap<number, number>;

export async function tintedPages(pdf: PdfSource, found: PdfPictures[], { layout, print, offset, paragraphs }: { layout: Layout; print: PrintedPage[]; offset: number; paragraphs: BookPara[] }): Promise<Tinted> {
  const out = new Map<number, number>();
  const kinds: number[][] = [];
  if (!pdf.renderWithout) return out;
  // A page may have only the end of what began on the one before.
  const withText = paragraphs.filter((para) => !para.isPicture && textOf(para).trim().length >= TEXT).flatMap(({ page }) => [page, page + 1]);
  for (const page of [...new Set(withText)].sort((a, b) => a - b)) {
    const printed = print[page + offset];
    const own = layout.pages[page];
    if (!printed || !own || printed.letters.length < TEXT) continue;
    const { images = [], drawings = [], rules = [] } = found[printed.number - 1] ?? {};
    // Drawing a page takes long, and most have nothing so large on them.
    const drawn = [...images, ...drawings, ...rules].map((one) => fromPdf(one, printed.view));
    const trim = shifted({ x0: 0, y0: 0, x1: own.width, y1: own.height }, printed.left, printed.top);
    if (drawn.reduce((sum, one) => sum + areaOf(one), 0) < WHOLE * areaOf(trim) || !isAlongEdges(drawn, trim)) continue;
    const bare = cropped(await withoutText(pdf, printed.number, SCALE), scaled(trim, SCALE));
    const tint = tintOf(bare, IN * SCALE);
    if (!tint) continue;
    const kind = kinds.findIndex((one) => one.every((value, c) => Math.abs(value - tint[c]!) <= SAME));
    out.set(page, kind < 0 ? kinds.push(tint) - 1 : kind);
  }
  return out;
}

interface Block { text: string; x: number; y: number; size: number; end: number }

/** A gap this wide, as a share of the size of the letters, is a space between two words in Latin letters. */
const GAP = 0.15;

/** What pieces of one line say from left to right, with the spaces between words in Latin letters, which are wider than what parts letters set wide. */
function saidAlong(pieces: Block[]): string {
  const own = [...pieces].sort((a, b) => a.x - b.x);
  const gaps = own.slice(1).map((one, i) => one.x - own[i]!.end);
  const usual = gaps.length > 1 ? Math.max(0, Math.min(...gaps)) : 0;
  return own.map(({ text, size }, i) => {
    const last = own[i - 1];
    if (!last) return text.trim();
    const isApart = /\s$/.test(last.text) || /^\s/.test(text) || gaps[i - 1]! - usual > GAP * Math.min(last.size, size);
    return (isApart && /[\p{Script=Latin}\d!-~]$/u.test(last.text.trim()) && /^[\p{Script=Latin}\d]/u.test(text.trim()) ? " " : "") + text.trim();
  }).join("");
}

/** Blocks of letters as one line where they stand beside each other, null where nothing tells which is first. */
export function bannerText(blocks: Block[]): string | null {
  const own = [...blocks].sort((a, b) => a.x - b.x);
  if (own.some((one, i) => i > 0 && one.x < own[i - 1]!.end - NEAR)) return null;
  const isLevel = own.every((one) => own.every((other) => one.y - one.size < other.y && other.y - other.size < one.y));
  return isLevel ? saidAlong(own) : null;
}

export interface Banners {
  /** The pages of the PDF with one that is not read. */
  unsure: number[];
  /** What the book has from print alone. */
  added: string[];
}

/**
 * Puts in the titles that only print has, set large over the text on the first page of a part with a ground of its own: InDesign has them on a master or in a placed file.
 * Set on `paragraphs`, each right before what is said under it, which is of the same title.
 */
export async function addBanners(pdf: PdfSource, paragraphs: BookPara[], tinted: Tinted, { print, layout, offset, body, owned }: { print: PrintedPage[]; layout: Layout; offset: number; body: number; owned: ReadonlyMap<number, ReadonlyMap<number, number>> }): Promise<Banners> {
  const found: { page: number; letters: string; text: string | null; bottom: number; size: number }[] = [];
  for (const page of tinted.keys()) {
    const printed = print[page + offset]!;
    const { height, width } = layout.pages[page]!;
    // Only letters that no paragraph has can be of one, and most pages have none there.
    const free = printed.y.flatMap((y, i) => (y >= EDGE * height - NEAR && y <= (1 - EDGE) * height + NEAR && !owned.get(page + offset)?.has(i) ? [i] : []));
    if (!free.length) continue;
    const { items } = await pdf.page(printed.number);
    const isDrawnAgain = drawnAgain();
    const lines = new Map<string, Block[]>();
    let columns = 0;
    for (const item of items) {
      if (isDrawnAgain(item)) continue;
      const { str: text, transform, width: along } = item;
      const size = heightOf(item);
      const [x, y] = [transform[4]! - printed.view[0]! - printed.left, printed.view[3]! - transform[5]! - printed.top];
      if (!lettersOf(text) || size < LARGE * body || x < 0 || x > width || y < EDGE * height || y > (1 - EDGE) * height) continue;
      if (!free.some((i) => Math.abs(printed.x[i]! - x) <= NEAR && Math.abs(printed.y[i]! - y) <= NEAR)) continue;
      const key = `${Math.round(size)}|${Math.round(y)}`;
      append(lines, key, { text, x, y, size, end: x + along });
      if (item.dir === "ttb") columns += 1;
    }
    const all = [...lines.values()].map((own): Block => ({ ...own[0]!, text: saidAlong(own), x: Math.min(...own.map(({ x }) => x)), end: Math.max(...own.map(({ end }) => end)) }));
    if (!all.length) continue;
    const letters = sortedLetters(lettersOf(all.map(({ text }) => text).join("")));
    if (letters.length < 2 || letters.length > TITLE_CHARS) continue;
    found.push({ page, letters, text: columns > 1 ? null : bannerText(all), bottom: Math.max(...all.map(({ y }) => y)), size: Math.max(...all.map(({ size }) => size)) });
  }
  const unsure: number[] = [];
  const added: string[] = [];
  for (const one of found) {
    // What is said on page after page is a head.
    if (found.some((other) => Math.abs(other.page - one.page) === 1 && other.letters === one.letters)) continue;
    const at = paragraphs.findIndex((para) => para.page === one.page && !para.isPicture && textOf(para).trim() !== "");
    const first = paragraphs[at];
    const isUnder = (para: BookPara): boolean => !para.place || para.place.page !== one.page + offset || print[para.place.page]!.y[para.place.at]! > one.bottom;
    const { number } = print[one.page + offset]!;
    const same = found.filter(({ letters }) => letters === one.letters);
    // On each second page of one ground, it may be a head too.
    const isMaybeHead = same.some(({ page }) => Math.abs(page - one.page) === 2 && [page, (page + one.page) / 2].every((on) => tinted.get(on) === tinted.get(one.page)));
    if (isMaybeHead || !first || !isUnder(first) || one.text === null || same.some(({ text }) => text !== one.text)) {
      unsure.push(number);
      continue;
    }
    paragraphs.splice(at, 0, {
      page: one.page, story: `banner-${one.page}`, inlines: [{ kind: "text", text: one.text, marks: PLAIN }], styleName: "", size: one.size, bold: true, align: "align-center", look: PLAIN_LOOK, startsPage: false, blanks: 0, table: null,
      place: null, isPlaced: true, opensPage: false, isPicture: false, isCaption: false, isBanner: true,
    });
    added.push(one.text);
  }
  return { unsure: pagesOf(unsure), added };
}

/** What a banner has under it, up to the text: lines of their own in the middle, a few at most. */
export function underBanner(paragraphs: BookPara[], at: number): number[] {
  const out: number[] = [];
  const { page } = paragraphs[at]!;
  for (let i = at + 1; i < paragraphs.length && out.length <= UNDER; i += 1) {
    const para = paragraphs[i]!;
    const text = textOf(para).trim();
    if (para.page !== page || para.isPicture || para.table !== null || para.align !== "align-center" || !para.isPlaced || text.length > TITLE_CHARS) break;
    if (text) out.push(i);
  }
  return out.length > UNDER ? [] : out;
}

/** Makes one title of each banner and what is under it, of the first level within its chapter. Set on `infos`, `joined` and `gaps`. */
export function settleBanners(infos: ParaInfo[], paragraphs: BookPara[], { joined, gaps, listed, tinted, body }: { joined: Map<number, number>; gaps: Map<number, string>; listed: ReadonlySet<number>; tinted: Tinted; body: number }): void {
  const banners = paragraphs.flatMap((para, at) => (para.isBanner ? [at] : []));
  if (!banners.length) return;
  const top = Math.max(1, ...[...listed].map((at) => infos[at]!.headingLevel));
  const within = infos.filter(({ index, headingLevel }) => headingLevel > top && !listed.has(index)).map(({ headingLevel }) => headingLevel);
  const level = Math.min(DEEPEST, within.length ? Math.min(...within) : top + 1) as ParaInfo["headingLevel"];
  for (const at of banners) {
    const own = [at, ...underBanner(paragraphs, at)];
    // What the contents list has is of the level it has there.
    const known = own.filter((one) => listed.has(one) && infos[one]!.headingLevel).map((one) => infos[one]!.headingLevel);
    const levelHere = known.length ? (Math.min(...known) as typeof level) : level;
    own.forEach((one, i) => {
      infos[one]!.headingLevel = levelHere;
      const next = own[i + 1];
      if (next === undefined) return;
      joined.set(one, next);
      if (/[，、；：,;:]\s*$/.test(infos[one]!.text)) gaps.set(next, "");
    });
  }
  // Titles that only such parts have are under theirs, bold or not, whatever the depth of the others.
  if (level === DEEPEST) return;
  const looks = new Map<string, number[]>();
  for (const { index, styleName, fontSizePt, headingLevel } of infos) if (styleName && !headingLevel && !paragraphs[index]!.isPicture && textOf(paragraphs[index]!).trim()) append(looks, `${styleName}|${fontSizePt}`, index);
  const isShort = (at: number): boolean => infos[at]!.text.length <= TITLE_CHARS && !infos[at]!.inTable && !/[。，；：:]\s*$/.test(infos[at]!.text);
  const isOver = (at: number): boolean => textOf(paragraphs[at + 1] ?? paragraphs[at]!).trim().length > infos[at]!.text.length;
  for (const own of looks.values()) {
    if (own.length < ALIKE || (infos[own[0]!]!.fontSizePt ?? 0) < body * LARGER || !own.every((at) => tinted.has(paragraphs[at]!.page) && isShort(at)) || own.filter(isOver).length < NEARLY_ALL * own.length) continue;
    for (const at of own) infos[at]!.headingLevel = DEEPEST;
  }
}

/** The parts of a book on grounds of their own, and the pages of those that begin or end within a paragraph. */
export interface TintedParts {
  parts: BookPara[][];
  unsure: number[];
}

/** The parts of the text that stand on tinted pages, each from a title on: none on a ground that only whole chapters have, nor where most of the text is so. */
export function tintedParts(paragraphs: BookPara[], runs: { title: BookPara | null; own: BookPara[] }[], tinted: Tinted, isTitle: (para: BookPara) => boolean, reachOf: (para: BookPara) => number): TintedParts {
  const said = runs.flatMap(({ own }) => own).filter((para) => textOf(para).trim());
  const pages = new Set(said.map(({ page }) => page));
  if (!tinted.size || [...pages].filter((page) => tinted.has(page)).length * 2 >= pages.size) return { parts: [], unsure: [] };
  const groundOf = (page: number): number | undefined => tinted.get(page);
  const parts: { ground: number; own: BookPara[] }[] = [];
  const unsure = new Map<number, number>();
  /** The grounds that some chapter has under but a part of it. */
  const partial = new Set<number>();
  for (const { title, own } of runs) {
    const spans: { ground: number; own: BookPara[] }[] = [];
    let last: BookPara | null = null;
    for (const para of own) {
      const ground = groundOf(para.page);
      if (ground !== undefined && last && groundOf(last.page) === ground && !para.isBanner) spans.at(-1)!.own.push(para);
      else if (ground !== undefined) spans.push({ ground, own: [para] });
      last = para;
    }
    for (const { ground, own: span } of spans) {
      const [first, end] = [span[0]!, span.at(-1)!];
      const [before, after] = [own[own.indexOf(first) - 1], own[own.indexOf(end) + 1]];
      const isBegun = isTitle(first) || (!before && title !== null && title.page !== first.page);
      const isCut = (before !== undefined && groundOf(before.page) !== ground && reachOf(before) >= first.page) || groundOf(reachOf(end)) !== ground;
      if (!isBegun || isCut) for (const { page } of span) unsure.set(page, ground);
      else parts.push({ ground, own: span });
      // What is further off, as a word on whoever wrote it, is of another piece.
      const isPlain = (para: BookPara | undefined): boolean => para !== undefined && groundOf(para.page) !== ground && textOf(para).trim() !== "";
      if ((isPlain(before) && first.page - reachOf(before!) <= 1) || (isPlain(after) && after!.page - reachOf(end) <= 1)) partial.add(ground);
    }
  }
  return { parts: parts.filter(({ ground }) => partial.has(ground)).map(({ own }) => own), unsure: [...unsure].flatMap(([page, ground]) => (partial.has(ground) ? [page] : [])) };
}

/** Tells of the parts that are in boxes for the ground of their pages, and of what of them is not sure. */
export function pageGroundItems({ parts, unsure }: TintedParts, banners: { unsure: number[]; added: string[] }, numbersOf: (pages: number[]) => number[]): ReportItem[] {
  const report: ReportItem[] = [];
  const told = (level: ReportItem["level"], code: string, message: string, pages: number[]): void => {
    if (pages.length) report.push({ level, code, message, detail: `PDF 第 ${pages.join("、")} 頁`, pages });
  };
  told("green", "page-grounds", `有 ${parts.length} 個部分的頁面有整頁底色，已放在淺色底框內`, numbersOf(parts.flat().map(({ page }) => page)));
  told("yellow", "page-grounds-unsure", "有些頁面有整頁底色，但未能確定底色由哪一段開始或完結，沒有加底框，請核對", numbersOf(unsure));
  told("yellow", "banners-unsure", "有些頁面上方有大字標題，但未能確定字的次序，或是否書眉，沒有放入 EPUB；如是標題，請自行補上", banners.unsure);
  return report;
}
