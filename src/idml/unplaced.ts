import type { PdfSource } from "../tables/pdf.js";
import type { ReportItem } from "../types.js";
import { candidatesOn } from "./alike.js";
import type { Candidate, PageCandidates } from "./candidates.js";
import { NUMBERED } from "./figures.js";
import { imprintOf } from "./imprint.js";
import { areaOf, overlap } from "./layout.js";
import { CAPTION_GAP } from "./pictures.js";
import type { BookPara, IdmlBook } from "./read.js";
import { excerpt, textOf } from "./stories.js";
import { told } from "./structure.js";
import type { Box } from "./types.js";
import { isWithin, type Mark } from "./untold.js";

/** The words of a picture that is not in the book, which stay in the text. */
export interface Unplaced {
  /** The page of the PDF, counted from 1. */
  number: number;
  /** The paragraphs that name its parts, which are read together after the box they would else be in. */
  labels: number[];
  /** Those that say what it is of. */
  caption: number[];
}

/** A picture has so many labels at least, each in a frame of its own and no longer than this. */
export const LABELS = 3;
export const LABEL_CHARS = 16;
/** What names a picture right under it, where nothing else says it is a caption, is no longer than this. */
const NAME_CHARS = 40;
/** Smaller letters than so much of the text's tell a caption. */
const SMALLER = 0.95;
export const SENTENCE = /[。！？；]|[.!?]\s/;
/** Smaller than this on a side, in points, it is seldom a picture that has words. */
const LEAST = 40;
/** What takes so much of its page is the ground of its text. */
export const GROUND = 0.6;

const isInside = (text: Box, box: Box): boolean => overlap(text, box) > 0.5 * areaOf(text);
/** How far a text is under a picture, or over it, null where it is beside it. */
function gapTo(text: Box, box: Box): number | null {
  if (Math.min(text.x1, box.x1) <= Math.max(text.x0, box.x0)) return null;
  return Math.max(text.y0 - box.y1, box.y0 - text.y1);
}

/** What stays in the text of the pictures of a page that are not in the book, `inBook` being what is; `titles` and what is in `taken` are words of something else. */
export function unplacedOn({ number, candidates }: PageCandidates, paragraphs: BookPara[], inBook: Mark[], titles: ReadonlySet<number>, taken: ReadonlySet<number>, body: number): Unplaced[] {
  const isThere = ({ box, isTaken }: Candidate): boolean => isTaken || isWithin({ number, box }, inBook);
  const all = candidates.filter(({ kind, share }) => (kind === "picture" || kind === "drawing") && share < GROUND);
  const [there, left] = [all.filter(isThere), all.filter((one) => !isThere(one) && Math.min(one.box.x1 - one.box.x0, one.box.y1 - one.box.y0) >= LEAST)];
  const texts = candidates.filter(({ kind, paragraphs: own }) => kind === "text" && own.every((index) => paragraphs[index]!.table === null && !titles.has(index) && !taken.has(index)));
  const isPlaced = ({ paragraphs: own }: Candidate): boolean => own.every((index) => paragraphs[index]!.isPlaced);
  const isCaption = ({ paragraphs: own }: Candidate): boolean => own.every((index) => paragraphs[index]!.isCaption);
  const isLabel = (one: Candidate): boolean => !isCaption(one) && one.text.length <= LABEL_CHARS && !SENTENCE.test(one.text);
  const used = new Set<Candidate>();
  const found = left.sort((a, b) => areaOf(b.box) - areaOf(a.box)).map((one) => {
    const inside = candidates.filter((text) => text.kind === "text" && isInside(text.box, one.box) && !used.has(text));
    const own = inside.filter((text) => texts.includes(text) && isPlaced(text) && isLabel(text));
    const stories = new Set(own.flatMap((text) => text.paragraphs.map((index) => paragraphs[index]!.story)));
    // With other text on it, it is what that stands on.
    const labels = stories.size >= LABELS && inside.every((text) => own.includes(text) || isCaption(text)) ? own : [];
    for (const text of labels) used.add(text);
    return { one, labels, caption: [] as Candidate[] };
  });
  for (const text of texts) {
    if (used.has(text)) continue;
    const near = [...there.map(({ box }) => ({ box, to: null })), ...found.map((to) => ({ box: to.one.box, to }))]
      .flatMap(({ box, to }) => {
        const gap = isInside(text.box, box) ? 0 : gapTo(text.box, box);
        return gap !== null && gap <= CAPTION_GAP ? [{ gap, to, isUnder: text.box.y0 >= box.y1 - CAPTION_GAP }] : [];
      }).sort((a, b) => a.gap - b.gap)[0];
    if (!near?.to) continue;
    const isSmall = text.paragraphs.every((index) => (paragraphs[index]!.size ?? body) <= SMALLER * body);
    const isName = !near.to.caption.length && near.isUnder && text.text.length <= NAME_CHARS && !SENTENCE.test(text.text) && ((near.to.labels.length > 0 && isPlaced(text)) || isSmall);
    // The text may begin with the number of a picture that it tells of.
    const isNumbered = NUMBERED.test(text.text) && (isSmall || (text.text.length <= NAME_CHARS && !SENTENCE.test(text.text)));
    if (isCaption(text) || isNumbered || isName) near.to.caption.push(text);
  }
  const indexes = (own: Candidate[]): number[] => own.flatMap((one) => one.paragraphs).sort((a, b) => a - b);
  return found.filter(({ labels, caption }) => labels.length || caption.length).map(({ labels, caption }) => ({ number, labels: indexes(labels), caption: indexes(caption) }));
}

/** The same for some pages of the PDF. */
export async function unplacedWords(book: IdmlBook, pdf: PdfSource, numbers: number[], inBook: Mark[], titles: ReadonlySet<number>, taken: ReadonlySet<number>): Promise<Unplaced[]> {
  const out: Unplaced[] = [];
  const others = new Set([...taken, ...imprintOf(book)]);
  // Where no text is, none is left of a picture.
  const written = new Set(book.paragraphs.flatMap((para) => (textOf(para).trim() ? [book.print[para.page + book.match.offset]?.number] : [])));
  for (const number of numbers.filter((one) => written.has(one))) out.push(...unplacedOn(await candidatesOn(book, pdf, number), book.paragraphs, inBook, titles, others, book.usual.size));
  return out;
}

/** Tells which words of pictures are in the text without them. */
export function unplacedItems({ paragraphs }: Pick<IdmlBook, "paragraphs">, all: Unplaced[]): ReportItem[] {
  return told("picture-words-left", `有 ${all.length} 幅圖沒有放入，圖內文字或圖說留在正文，請核對`, all.map(({ number, labels, caption }) => ({
    number, said: `：${[...(labels.length ? [`圖內 ${labels.length} 段文字`] : []), ...(caption.length ? [`圖說${excerpt(caption.map((index) => textOf(paragraphs[index]!).trim()).join(" "))}`] : [])].join("，")}`,
  })));
}
