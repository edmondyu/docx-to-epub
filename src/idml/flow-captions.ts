import { mainOf } from "./lists.js";
import { around } from "./layout.js";
import { captionOf, isShort } from "./pictures.js";
import type { Plate } from "./plates.js";
import { letterBox, lettersOf, reachIn } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import { excerpt, textOf } from "./stories.js";
import { pageIn, told } from "./structure.js";
import { cellsIn } from "./tables.js";
import type { ReportItem } from "../types.js";
import type { Box, Graphic, Inline } from "./types.js";

/** What a caption belongs to: a cut picture, or the paragraph that has it. */
type Target = Plate | BookPara;

export interface FlowCaptions {
  /** The captions of each, by their positions. */
  of: Map<Target, number[]>;
  report: ReportItem[];
}

/** Two pictures as near to a caption as this leave it unsure whose it is, in points. */
const ALIKE = 5;

const styleOf = ({ styleName, size }: BookPara): string => `${styleName}|${size}`;
const pictureIn = ({ inlines }: BookPara, pictures: ReadonlyMap<string, Graphic>): Graphic[] => inlines.flatMap((one) => (one.kind === "graphic" && !one.inLine ? (pictures.get(one.id) ?? []) : []));

/**
 * Finds the captions that are set in the running text, by the paragraph style that those in frames of their own have, each beside or under one picture.
 * One that is as near to several, or to none, stays in the text and is told of.
 */
export function flowCaptions(book: IdmlBook, pictures: ReadonlyMap<string, Graphic>, plates: Plate[], isOther: (index: number) => boolean): FlowCaptions {
  const { paragraphs, print } = book;
  // Where captions are set as the text is, nothing tells them from it.
  const letters = new Map<string, number>();
  for (const para of paragraphs) if (!para.isPlaced && !para.isCaption) letters.set(styleOf(para), (letters.get(styleOf(para)) ?? 0) + textOf(para).length);
  const usual = mainOf(letters);
  const known = new Set(paragraphs.filter((para) => para.isCaption && para.styleName).map(styleOf).filter((style) => style !== usual));
  const of: FlowCaptions["of"] = new Map();
  const gone = new Set(plates.flatMap(({ caption, words }) => [...caption, ...words]));
  const own = paragraphs.flatMap((para, index) => (known.has(styleOf(para)) && !para.isPlaced && !para.isPicture && !para.isCaption && para.table === null && !gone.has(index) && !isOther(index) && isShort({ paragraphs: [para] }) ? [index] : []));
  const targets = own.length ? [
    ...plates.filter(({ isTable, isFull, caption }) => !isTable && !isFull && !caption.length).map((one): { of: Target; page: number; box: Box } => ({ of: one, page: one.page, box: one.box })),
    ...paragraphs.flatMap((para, index) => (paragraphs[index + 1]?.isCaption || textOf(para).trim() || gone.has(index) || isOther(index) ? [] : pictureIn(para, pictures).map(({ page, box }): { of: Target; page: number; box: Box } => ({ of: para, page, box })))),
  ] : [];
  const unsure: number[] = [];
  for (const index of own) {
    const para = paragraphs[index]!;
    const before = paragraphs[index - 1];
    const near = targets.filter(({ page }) => page === para.page);
    let found: Target | undefined;
    // Right under a line of pictures alone, it is of all of them.
    if (before && before.story === para.story && before.page === para.page && !textOf(before).trim() && near.some((one) => one.of === before)) found = before;
    else if (para.place) {
      const { page, at } = para.place;
      const { x, y } = print[page]!;
      const box = x.slice(at, Math.max(at + 1, reachIn(print, para.place, para) + 1)).map((left, i) => letterBox(left, y[at + i]!, para.size ?? 0, book.isVertical)).reduce(around);
      const gaps = near.flatMap((one) => { const gap = gapOf(one.box, box, para); return gap === null ? [] : [{ of: one.of, gap }]; }).sort((a, b) => a.gap - b.gap);
      if (gaps[0] && (gaps[1] === undefined || gaps[1].of === gaps[0].of || gaps[1].gap - gaps[0].gap > ALIKE)) found = gaps[0].of;
    }
    const lines = found && of.get(found);
    // What another line is of already is not of this one, but where the two are one caption.
    if (!found || (lines && lines.at(-1) !== index - 1)) {
      if (near.length) unsure.push(index);
    } else if (lines) lines.push(index);
    else of.set(found, [index]);
  }
  const line = (index: number): { number: number | null; said: string } => ({ number: pageIn(book, index), said: excerpt(textOf(paragraphs[index]!).trim()) });
  const bound = [...of.values()].flat().sort((a, b) => a - b);
  return {
    of,
    report: [
      ...told("captions-in-text", `有 ${bound.length} 段排在正文裏的圖說，已按樣式和位置放到所屬的圖下面`, bound.map(line)).map((item) => ({ ...item, level: "green" as const })),
      ...told("captions-unsure", `有 ${unsure.length} 段文字的樣式與圖說相同，但未能確定屬於哪一幅圖，已留在正文，請核對`, unsure.map(line)),
    ],
  };
}

export interface PictureLabels {
  /** The words right over each picture, by its id. */
  of: Map<string, Inline[]>;
  /** The rows they are, by their positions. */
  rows: Set<number>;
}

/** A label over a picture is a name or a few words. */
const LABEL_LETTERS = 12;

/** The names over pictures that stand side by side, where a table has them in a row of its own right over as many pictures in the next. */
export function labelsOver({ paragraphs }: Pick<IdmlBook, "paragraphs">, hasPicture: (id: string) => boolean): PictureLabels {
  const out: PictureLabels = { of: new Map(), rows: new Set() };
  for (const [index, para] of paragraphs.entries()) {
    const under = paragraphs[index + 1];
    if (para.table === null || para.isPicture || para.inlines.some((one) => one.kind === "gap" && one.isWithin) || !under || under.story !== para.story || textOf(under).trim() || paragraphs[index - 1]?.table === para.table) continue;
    const ids = under.inlines.flatMap((one) => (one.kind === "graphic" ? [one.id] : []));
    const cells = cellsIn(para);
    const isLabel = (inlines: Inline[]): boolean => { const { length } = lettersOf(textOf({ inlines })); return length > 0 && length <= LABEL_LETTERS && inlines.every(({ kind }) => kind === "text"); };
    if (ids.length < 2 || cells.length !== ids.length || !ids.every(hasPicture) || !cells.every(isLabel)) continue;
    ids.forEach((id, i) => out.of.set(id, cells[i]!));
    out.rows.add(index);
  }
  return out;
}

/** How far a caption is from a picture it may be of, null where it is of another. */
function gapOf(picture: Box, box: Box, para: BookPara): number | null {
  if (!captionOf(picture, [{ box, paragraphs: [para] }])) return null;
  const [across, down] = [Math.max(picture.x0, box.x0) - Math.min(picture.x1, box.x1), Math.max(picture.y0, box.y0) - Math.min(picture.y1, box.y1)];
  return Math.max(0, across, down);
}
