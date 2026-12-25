import type { ImageProcessor, ImageRef, ReportItem } from "../types.js";
import type { PdfSource } from "../tables/pdf.js";
import type { PageCandidates } from "./candidates.js";
import { cutter, pictureFile, type Without } from "./capture.js";
import { settle, type Judged } from "./judge.js";
import { areaOf, around, clipped, overlap, shifted } from "./layout.js";
import { lettersOf } from "./print.js";
import { byReading, type BookPara, type IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import type { Box } from "./types.js";

/** A page shown to a model, with its reply as it came, null when none did. */
export interface JudgedPage {
  page: PageCandidates;
  reply: unknown;
}

/** A picture a model chose, cut out and ready to stand in the text. */
export interface Plate {
  image: ImageRef;
  /** Its page in the InDesign file, the first read of a spread, counted from 0. */
  page: number;
  /** On that page, from its top left. */
  box: Box;
  /** Whether it is the ground of its page, with whatever text there is over it. */
  isFull: boolean;
  /** The paragraphs that say what it is of, which go under it. */
  caption: number[];
  /** The paragraphs drawn in it, which leave the running text for its alternative text. */
  words: number[];
}

export interface Plates {
  plates: Plate[];
  /** The pages of the PDF whose every candidate is settled, for or against. */
  settled: Set<number>;
  /** What was left out for someone to look at. */
  unsure: number;
  report: ReportItem[];
}

const FULL = 0.6;
/** A page of running text has more letters than this, whatever its folio and head. */
const FEW_LETTERS = 20;
/** The share of a page at its edges where folios and running heads stand. */
const EDGE = 0.16;
/** This many letters on either side of what a picture catches tell whose text it is. */
const CONTEXT = 6;
/** Fewer letters than this together may be of anything. */
const TELLING = 4;
/** A picture this much of which is an image has nothing else to lose when only images are drawn. */
const IMAGE = 0.5;
/** A frame of text this much of which is within a picture stands in it. */
const TOUCH = 0.1;
/** Words of a picture longer than this together are text to read, and stay so. */
const WORDS_MAX = 60;
const CAPTION_MAX = 200;
const SENTENCES = /[。！？!?].*[。！？!?]/s;
/** Of its page, what is taken for decoration must take this much to be told of page by page. */
const NOTICED = 0.1;

type Origin = "text" | "head" | "file";
type Why = "unsure" | "no-reply" | "table" | "taken" | "cut" | "words" | "blank" | "no-page";
const WHY: Record<Why, string> = {
  unsure: "AI 沒有把握",
  "no-reply": "AI 沒有回覆或回覆無法使用",
  table: "表格，暫不擷取成圖",
  taken: "和已放入的圖重疊",
  cut: "跨頁圖，PDF 分在兩頁",
  "no-page": "INDD 沒有這一頁",
  words: "圖和文字未能分開",
  blank: "在 PDF 的位置是空白",
};

const pagesOf = (numbers: number[]): number[] => [...new Set(numbers)].sort((a, b) => a - b);
const linesOf = (rows: { number: number; text: string }[]): string => [...new Set(rows.map(({ number, text }) => `PDF 第 ${number} 頁：${text}`))].join("\n");

/** Cuts out the pictures a model chose, numbered on from `count`; `titles` are the paragraphs that stay in the text whatever it says. */
export async function cutPlates(book: IdmlBook, pdf: PdfSource, processor: ImageProcessor, judged: JudgedPage[], titles: Set<number>, count: number): Promise<Plates> {
  const { paragraphs, print, match, layout, contents } = book;
  const cut = cutter(book, pdf, processor);
  const plates: Plate[] = [];
  const settled = new Set<number>();
  const kept: number[] = [];
  const low: { number: number; text: string }[] = [];
  const unsure: { number: number; text: string }[] = [];
  const decoration: { large: { number: number; text: string }[]; small: number[] } = { large: [], small: [] };
  const taken = new Set<number>();
  const flowing = new Set(paragraphs.filter((para) => !para.isPlaced && textOf(para).trim()).map(({ story }) => story));
  /** For each page as printed, the paragraph each of its letters is of, where that begins on it. */
  const owners = new Map<number, Map<number, number>>();
  paragraphs.forEach(({ place, ...para }, index) => {
    if (!place) return;
    const own = owners.get(place.page) ?? new Map<number, number>();
    owners.set(place.page, own);
    for (let i = 0; i < lettersOf(textOf(para)).length; i += 1) own.set(place.at + i, index);
  });
  const said = [...paragraphs, ...[...book.notes.values()].flat()].map((para) => lettersOf(textOf(para))).join("\n");
  const heads = book.leftOut.filter(({ reason }) => reason === "running-head" || reason === "master").map(({ text }) => lettersOf(text)).join("\n");
  /** What a letter is of that no paragraph beginning on its page has: text that goes on from the page before or a note, a running head, or a placed file. */
  const originOf = (at: number, i: number): Origin => {
    const { letters, x, y } = print[at]!;
    const page = layout.pages[at - match.offset]!;
    // Numbers further in are of a chart.
    const isAtEdge = Math.min(x[i]! / page.width, 1 - x[i]! / page.width, y[i]! / page.height, 1 - y[i]! / page.height) < EDGE;
    const own = owners.get(at);
    let [from, to] = [i, i + 1];
    while (from > 0 && i - from < CONTEXT && !own?.has(from - 1)) from -= 1;
    while (to < letters.length && to - i <= CONTEXT && !own?.has(to)) to += 1;
    const near = letters.slice(from, to);
    // A folio runs on into the head beside it.
    const words = near.replace(/\d/g, "");
    if (isAtEdge && (!words || heads.includes(words))) return "head";
    return near.length >= TELLING && said.includes(near) ? "text" : "file";
  };
  /** Whether a paragraph can be taken from where it stands. */
  const isFree = (index: number): boolean => {
    const para = paragraphs[index]!;
    return para.isPlaced && para.table === null && !para.isCaption && !titles.has(index) && !contents.has(index) && !taken.has(index) && !para.inlines.some(({ kind }) => kind === "note" || kind === "graphic");
  };

  for (const { page, reply } of [...judged].sort((a, b) => a.page.number - b.page.number)) {
    const { number, candidates } = page;
    const result = settle(page, reply);
    const byId = new Map(candidates.map((one) => [one.id, one]));
    const doubt = (why: Why): void => void unsure.push({ number, text: WHY[why] });
    for (const { reason } of result.unsure) doubt(reason);
    if (!result.unsure.some(({ reason }) => reason === "no-reply")) settled.add(number);
    const texts = candidates.filter(({ kind }) => kind === "text");
    const halves = print.flatMap((printed, at) => (printed.number === number && layout.pages[at - match.offset] ? [{ printed, at: at - match.offset, own: layout.pages[at - match.offset]! }] : []));

    /** The pages with running text that the PDF has no letters of, while it may have those of the rest. */
    const outlined = new Set(paragraphs.filter((para) => !para.place && flowing.has(para.story) && textOf(para).trim()).map(({ page: on }) => on));

    const make = async ({ box: drawn, kind, parts, caption }: Judged): Promise<Why | null> => {
      if (!halves.some(({ printed: { left, top }, own }) => overlap(drawn, { x0: left, y0: top, x1: left + own.width, y1: top + own.height }) > 0)) return "no-page";
      const inside = texts.filter((one) => overlap(one.box, drawn) > 0.5 * areaOf(one.box));
      const isLabelled = kind === "diagram" || kind === "logo";
      // A label that sticks out is of the picture as a whole.
      const box = isLabelled ? clipped([drawn, ...inside.map((one) => one.box)].reduce(around), page.trim) : drawn;
      if (inside.some((one) => one.paragraphs.some((index) => paragraphs[index]!.table !== null))) return "table";
      // Where text runs through the picture and the PDF has no letters, it is printed as outlines, as shapes.
      const isTextPage = halves.some(({ printed: { left, top, letters }, at }) => (letters.length < FEW_LETTERS || outlined.has(at)) && layout.frames.some(({ story, page: on, box: frame }) => {
        const own = shifted(frame, left, top);
        return on === at && flowing.has(story) && overlap(own, box) > TOUCH * areaOf(own);
      }));
      const isOutlined = isTextPage || inside.some((one) => one.paragraphs.some((index) => !paragraphs[index]!.place));
      /** The paragraphs with letters printed there, and what other letters there are. */
      const printed = new Set(halves.flatMap(({ printed: { x, y, left, top }, at }) => x.flatMap((across, i) => (across + left > box.x0 && across + left < box.x1 && y[i]! + top > box.y0 && y[i]! + top < box.y1 ? [owners.get(at + match.offset)?.get(i) ?? originOf(at + match.offset, i)] : []))));
      const isPrinted = printed.size > 0;
      let words: number[] = [];
      let without: Without | undefined;
      const hasImage = parts.some((id) => byId.get(id)!.kind === "picture");
      const isImage = parts.reduce((sum, id) => sum + (byId.get(id)!.image ?? 0) * areaOf(byId.get(id)!.box), 0) >= IMAGE * areaOf(box);
      if (isLabelled) {
        // Its labels are drawn with it, so none may be said again in the text.
        words = inside.flatMap((one) => one.paragraphs);
        if (isTextPage) return "words";
        const said = words.map((index) => textOf(paragraphs[index]!).trim());
        if (!words.every(isFree) || said.join("").length > WORDS_MAX || said.some((text) => SENTENCES.test(text))) return "words";
        // The end of a line beside it is none of its words, and can go only where no word of its own would go too.
        const isAlone = !words.length && !printed.has("file") && !!pdf.renderWithout;
        if (!isAlone && [...printed].some((one) => one === "text" || (typeof one === "number" && !words.includes(one)))) return "words";
        if (isAlone && isPrinted) without = "text";
      } else if (isPrinted || isOutlined) {
        // Shapes may be words printed as outlines, which only images can be told from.
        if (!pdf.renderWithout || (isOutlined && !hasImage)) return "words";
        // Words of its own file would be lost.
        if (printed.has("file") || (isOutlined && !isImage)) return "words";
        without = isOutlined ? "all-but-images" : "text";
      }
      const { data, low: size } = await cut(number, box, without);
      if (!data) return "blank";
      if (size) low.push({ number, text: size });
      const under = caption.map((id) => byId.get(id)!).filter((one) => !inside.includes(one) && one.text.length <= CAPTION_MAX && one.paragraphs.every(isFree)).flatMap((one) => one.paragraphs);
      for (const index of [...words, ...under]) taken.add(index);
      // Of a spread, the page most of it is on, or the first read when it takes both.
      const shares = halves.map((half) => {
        const { left, top } = half.printed;
        return { half, share: overlap(box, { x0: left, y0: top, x1: left + half.own.width, y1: top + half.own.height }) / (half.own.width * half.own.height) };
      });
      const { half, share } = shares.filter((one) => one.share > 0.5 * Math.max(...shares.map((other) => other.share))).sort((a, b) => a.half.at - b.half.at)[0]!;
      const { left, top } = half.printed;
      plates.push({
        image: pictureFile(count + plates.length + 1, data, words.map((index) => textOf(paragraphs[index]!).trim()).join("、")),
        page: half.at, box: shifted(box, -left, -top), isFull: share >= FULL, caption: under, words,
      });
      kept.push(number);
      return null;
    };
    for (const one of result.judged) {
      const why = await make(one);
      if (why) doubt(why);
    }
    for (const id of result.decoration) {
      const one = byId.get(id)!;
      // A spread offered whole and by its pages is one thing.
      if (result.judged.some(({ box }) => overlap(box, one.box) >= 0.9 * Math.min(areaOf(box), areaOf(one.box)))) continue;
      if (one.share >= NOTICED) decoration.large.push({ number, text: `約佔版面 ${Math.round(one.share * 100)}%` });
      else decoration.small.push(number);
    }
  }

  const report: ReportItem[] = [];
  const add = (level: ReportItem["level"], code: string, message: string, rows: { number: number; text: string }[]): void => {
    if (rows.length) report.push({ level, code, message, detail: linesOf(rows), pages: pagesOf(rows.map(({ number }) => number)) });
  };
  if (kept.length) {
    const pages = pagesOf(kept);
    report.push({ level: "yellow", code: "pictures-judged", message: `有 ${kept.length} 張圖片由 AI 判斷後放入 EPUB，請核對圖片、圖說和位置`, detail: pages.map((number) => `PDF 第 ${number} 頁：${kept.filter((one) => one === number).length} 張`).join("\n"), pages });
  }
  add("yellow", "pictures-unsure", `有 ${unsure.length} 個圖片沒有放入 EPUB，請按頁碼核對；如需要，請自行補圖`, unsure);
  add("yellow", "pictures-decoration", `AI 認為有 ${decoration.large.length} 個較大的圖案是裝飾，沒有放入 EPUB，請按頁碼核對`, decoration.large);
  if (decoration.small.length) report.push({ level: "green", code: "small-decoration", message: `AI 認為有 ${decoration.small.length} 個細小圖案是裝飾，沒有放入 EPUB`, pages: pagesOf(decoration.small) });
  add("yellow", "judged-low-resolution", `由 AI 判斷放入的圖片有 ${low.length} 張解像度偏低，放大會不清晰；如有原圖，請更換`, low);
  return { plates, settled, unsure: unsure.length, report };
}

/** Before which group of `order`, the paragraphs as they are read, a picture stands. */
export function placeOf({ page, box, isFull }: Plate, order: number[][], { paragraphs, layout, pictures, print, match, isVertical }: IdmlBook, isTitle: (group: number[]) => boolean, imprint: Set<number>): number {
  const pageOf = (group: number[]): number => paragraphs[group[0]!]!.page;
  const numberOf = (at: number): number | undefined => print[at + match.offset]?.number;
  const next = order.findIndex((group) => pageOf(group) >= page);
  if (next < 0) return order.length;
  // On its own beside the page of the same spread that opens a chapter, it opens that chapter too.
  const isOpener = pageOf(order[next]!) === page + 1 && numberOf(page) === numberOf(page + 1) && isTitle(order[next]!);
  if (pageOf(order[next]!) !== page && !isOpener) return next;
  const on = pageOf(order[next]!);
  let end = next;
  while (order[end] && pageOf(order[end]!) === on) end += 1;
  const title = order.slice(next, end).findIndex(isTitle);
  const afterTitle = title < 0 ? next : next + title + 1;
  if (isFull || isOpener) return afterTitle;

  /** Whether running text starts before the picture, null where print does not show it. */
  const startsBefore = ({ place }: BookPara): boolean | null => {
    if (!place || place.page !== page + match.offset) return null;
    const own = print[place.page]!;
    return isVertical ? own.x[place.at]! > (box.x0 + box.x1) / 2 : own.y[place.at]! < (box.y0 + box.y1) / 2;
  };
  const boxOf = ({ story, place, size, inlines }: BookPara): Box | undefined => {
    const [first] = inlines;
    if (first?.kind === "graphic" && pictures.has(first.id)) return pictures.get(first.id)!.box;
    const frame = layout.frames.find((one) => one.story === story && one.page === page)?.box;
    return frame && place ? { ...frame, y0: Math.max(frame.y0, print[place.page]!.y[place.at]! - (size ?? 0)) } : frame;
  };
  const isShown = order.slice(next, end).some(([index]) => startsBefore(paragraphs[index!]!) !== null);
  let at = isShown ? next : end;
  for (let i = next; i < end; i += 1) {
    const para = paragraphs[order[i]![0]!]!;
    const own = para.isPlaced ? boxOf(para) : undefined;
    if (para.isPlaced ? own && byReading(own, box, isVertical) < 0 : startsBefore(para)) at = i + 1;
  }
  // A picture before it keeps its caption.
  while (at > next && at < end && paragraphs[order[at]![0]!]!.isCaption) at += 1;
  // The mark of a publisher stays within the imprint, and what stands over a title that opens its page is of its chapter.
  const isInImprint = order.slice(next, end).every(([index]) => imprint.has(index!));
  return Math.max(at, isInImprint ? next + 1 : title === 0 ? afterTitle : next);
}
