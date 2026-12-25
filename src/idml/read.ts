import type { PdfSource } from "../tables/pdf.js";
import type { ParaInfo, ReportItem } from "../types.js";
import { captionOf, sortPictures, strayPictures, type SkippedPicture } from "./pictures.js";
import { suggestTitles } from "./headings.js";
import { readLayout, type Layout } from "./layout.js";
import { openIdml } from "./package.js";
import { compareWithPrint, findPlace, lettersOf, matchPages, readPrint, usualSize, type PageMatch, type Place, type PrintedPage } from "./print.js";
import { readStories, textOf } from "./stories.js";
import { uprightPdf } from "./upright.js";
import { IdmlStyles } from "./styles.js";
import type { Box, Graphic, LeftOut, StoryPara, TextFrame } from "./types.js";

/** A paragraph of the text, in the order the book is read. */
export interface BookPara extends StoryPara {
  /** Its page in the InDesign file, counted from 0. */
  page: number;
  /** Where it begins in print, null when it was not found there. */
  place: Place | null;
  /** Whether it stands in a frame of its own, apart from the running text. */
  isPlaced: boolean;
  /** Whether it is the first on its page to begin there, after text that ended on another. */
  opensPage: boolean;
  /** Whether it is the caption of the picture before it. */
  isCaption: boolean;
}

/** A book read from its InDesign file and its PDF, to look over and to build from. */
export interface IdmlBook {
  /** The IDML itself, which the check reads again on its own. */
  data: Uint8Array;
  paragraphs: BookPara[];
  /** The same as the rules for headings know them; `index` is the position in `paragraphs`. */
  infos: ParaInfo[];
  notes: Map<string, StoryPara[]>;
  /** Text of the file that is not in the book. */
  leftOut: LeftOut[];
  /** The positions in `paragraphs` of the printed list of contents. */
  contents: Set<number>;
  /** Titles set in two paragraphs, by their positions, the first to the second. */
  joined: Map<number, number>;
  /** The pictures to cut out of the PDF, by their ids. */
  pictures: Map<string, Graphic>;
  skipped: SkippedPicture[];
  layout: Layout;
  print: PrintedPage[];
  match: PageMatch;
  isVertical: boolean;
  tables: number;
  emptyTables: number;
  report: ReportItem[];
}

export interface ReadInput {
  idml: Uint8Array;
  pdf: PdfSource;
  onPage?: (done: number) => void;
}

/** A story whose thread is this long carries the running text; others are put in by their places. */
const FLOW_FRAMES = 3;
const RUNNING_HEAD_PAGES = 3;
const RUNNING_HEAD_CHARS = 40;
/** Beside the running text, a head said only once or twice is at most this large. */
const SMALL_PRINT = 0.85;
/** The share of a page's height or width at its edges where running heads stand. */
const EDGE = 0.16;

const middle = ({ x0, y0, x1, y1 }: Box): [number, number] => [(x0 + x1) / 2, (y0 + y1) / 2];

/** The order in which frames on one page are read: along a shared column or line, else across the page. */
export function byReading(a: Box, b: Box, isVertical: boolean): number {
  if (isVertical) {
    const shared = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    return shared > 0.5 * Math.min(a.x1 - a.x0, b.x1 - b.x0) ? a.y0 - b.y0 : b.x1 - a.x1;
  }
  const shared = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return shared > 0.5 * Math.min(a.y1 - a.y0, b.y1 - b.y0) ? a.x0 - b.x0 : a.y0 - b.y0;
}

interface Placed {
  box: Box;
  paragraphs: BookPara[];
}

export async function readIdml({ idml, pdf: source, onPage }: ReadInput): Promise<IdmlBook> {
  const pdf = uprightPdf(source);
  const pkg = await openIdml(idml);
  const layout = readLayout(pkg);
  const stories = readStories(pkg, new IdmlStyles(pkg.styles), layout);
  const print = await readPrint(pdf, usualSize(layout.pages), layout.isRightToLeft, onPage);

  const frames = new Map<string, TextFrame[]>();
  for (const frame of layout.frames) frames.set(frame.story, [...(frames.get(frame.story) ?? []), frame]);
  const upright = new Set([...pkg.stories].filter(([, xml]) => /StoryOrientation="Vertical"/.test(xml)).map(([id]) => id));
  const verticalFrames = layout.frames.filter(({ story }) => upright.has(story)).length;
  const isVertical = verticalFrames * 2 > layout.frames.length;

  const leftOut: LeftOut[] = [];
  const leave = (reason: LeftOut["reason"], paragraphs: StoryPara[], page: number | null): void => {
    for (const para of paragraphs) {
      const text = textOf(para).trim();
      if (text) leftOut.push({ reason, text, page: page === null ? null : layout.pages[page]!.name });
      // Its notes go along.
      for (const one of para.inlines) {
        const own = one.kind === "note" ? stories.notes.get(one.id) : undefined;
        if (one.kind !== "note" || !own) continue;
        stories.notes.delete(one.id);
        leave(reason, own, page);
      }
    }
  };
  for (const text of stories.hidden) leftOut.push({ reason: "hidden", text, page: null });
  leave("endnote-story", stories.outsideNotes, null);

  const printed: { id: string; paragraphs: StoryPara[]; own: TextFrame[] }[] = [];
  for (const [id, paragraphs] of stories.paragraphs) {
    if (!paragraphs.length) continue;
    const own = frames.get(id);
    if (own) printed.push({ id, paragraphs, own });
    else leave(layout.unprinted.get(id) ?? "no-frame", paragraphs, null);
  }
  const match = matchPages(print, printed.map(({ paragraphs, own }) => ({ text: paragraphs.map(textOf).join(""), frame: own[0]! })));
  const isPrinted = (page: number): boolean => page + match.offset >= 0 && page + match.offset < print.length;
  const heads = runningHeads(printed, stories.paragraphs, layout);

  const flows: BookPara[][] = [];
  const placed = new Map<number, Placed[]>();
  for (const { id, paragraphs, own } of printed) {
    if (!own.some(({ page }) => isPrinted(page))) {
      leave("not-in-pdf", paragraphs, own[0]!.page);
      continue;
    }
    if (heads.has(id)) {
      leave("running-head", paragraphs, own[0]!.page);
      continue;
    }
    if (own.length >= FLOW_FRAMES) flows.push(placeFlow(paragraphs, own, print, match.offset));
    else for (const [page, one] of placeApart(paragraphs, own, print, match.offset)) placed.set(page, [...(placed.get(page) ?? []), one]);
  }
  const { single, skipped } = sortPictures({ layout, print, offset: match.offset, stories });
  for (const graphic of single) placed.set(graphic.page, [...(placed.get(graphic.page) ?? []), { box: graphic.box, paragraphs: [pictureOf(graphic)] }]);
  const paragraphs = inOrder(flows, placed, layout, isVertical, print);
  const infos = infosOf(paragraphs);
  const { contents, joined } = suggestTitles(infos, paragraphs.map(({ page }) => layout.pages[page]!.name));
  const book = { paragraphs, notes: stories.notes, leftOut, layout, print, match, isVertical };
  const drawn = await strayPictures({ layout, print, offset: match.offset, pdf, paragraphs });
  const report = [...drawn, ...readItems(stories.unread, paragraphs, stories.notes, contents, (page) => print[page + match.offset]?.number ?? null), ...compareWithPrint(book)];
  return { data: idml, ...book, infos, contents, joined, pictures: new Map(single.map((one) => [one.id, one])), skipped, tables: stories.tables, emptyTables: stories.emptyTables, report };
}

/** Short stories at a page's edge that say the same on several pages, or only its number. */
function runningHeads(stories: { id: string; paragraphs: StoryPara[]; own: TextFrame[] }[], all: Map<string, StoryPara[]>, layout: Layout): Set<string> {
  const sizes = new Map<number, number>();
  for (const { size, inlines } of stories.flatMap(({ paragraphs }) => paragraphs)) if (size) sizes.set(size, (sizes.get(size) ?? 0) + textOf({ inlines }).length);
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  // What is printed larger elsewhere, such as the chapter's title.
  const said = new Map<string, number>();
  for (const [id, paragraphs] of all) {
    for (const para of paragraphs) {
      const text = lettersOf(textOf(para));
      const size = layout.unprinted.get(id) === "master" ? Infinity : (para.size ?? 0);
      if (text.length > 1) said.set(text, Math.max(said.get(text) ?? 0, size));
    }
  }
  const found = new Map<string, { id: string; page: number }[]>();
  const small: { id: string; text: string; page: number; box: Box; size: number; isMaster: boolean }[] = [];
  const heads = new Set<string>();
  for (const { id, paragraphs, own } of stories) {
    const text = lettersOf(paragraphs.map(textOf).join(""));
    if (own.length !== 1 || text.length > RUNNING_HEAD_CHARS) continue;
    const { page, box } = own[0]!;
    const { width, height, name } = layout.pages[page]!;
    const [x, y] = middle(box);
    const isAtEdge = y < height * EDGE || y > height * (1 - EDGE) || x < width * EDGE || x > width * (1 - EDGE);
    if (!isAtEdge || paragraphs.some(({ inlines }) => inlines.some(({ kind }) => kind === "note" || kind === "graphic"))) continue;
    const size = Math.max(0, ...paragraphs.map((para) => para.size ?? 0));
    if (text !== "" && text === lettersOf(name)) heads.add(id);
    else if (text !== "" && size < body * SMALL_PRINT && (said.get(text) ?? 0) > size) small.push({ id, text, page, box, size, isMaster: said.get(text) === Infinity });
    found.set(text, [...(found.get(text) ?? []), { id, page }]);
  }
  // Once in the book it may as well be the title on the imprint page, unless others stand where it does.
  for (const { id, text, box, size, isMaster } of small) {
    const isTwice = new Set(small.filter((one) => one.text === text).map(({ page }) => page)).size > 1;
    const alike = small.filter((one) => one.size === size && Math.abs(one.box.y0 - box.y0) <= TOUCH && Math.abs(one.box.y1 - box.y1) <= TOUCH);
    if (isMaster || isTwice || new Set(alike.map(({ page }) => page)).size >= RUNNING_HEAD_PAGES) heads.add(id);
  }
  for (const same of found.values()) {
    if (new Set(same.map(({ page }) => page)).size >= RUNNING_HEAD_PAGES) for (const { id } of same) heads.add(id);
  }
  return heads;
}

const withPlace = (para: StoryPara, page: number, place: Place | null, isPlaced: boolean): BookPara => ({ ...para, page, place, isPlaced, opensPage: false, isCaption: false });

/** A title too short to be found in print, or outlined there. */
const TITLE_LETTERS = 30;

/** Finds the page of each paragraph of running text, which the InDesign file does not say. */
function placeFlow(paragraphs: StoryPara[], frames: TextFrame[], print: PrintedPage[], offset: number): BookPara[] {
  const pages = new Set(frames.map(({ page }) => page + offset));
  let at: Place = { page: Math.max(0, frames[0]!.page + offset), at: 0 };
  const out = paragraphs.map((para) => {
    const place = findPlace(print, textOf(para), at, undefined, (page) => pages.has(page));
    const page = (place ?? at).page;
    // Past half of it, so that the same words said again right after are found where they are printed again.
    if (place) at = { page, at: place.at + Math.ceil(lettersOf(textOf(para)).length / 2) };
    return withPlace(para, page - offset, place, false);
  });
  // A title not found goes with what follows it.
  for (let i = out.length - 2; i >= 0; i -= 1) {
    const [para, next] = [out[i]!, out[i + 1]!];
    const isTitle = lettersOf(textOf(para)).length <= TITLE_LETTERS && (para.size ?? 0) >= (next.size ?? 0);
    if (!para.place && isTitle && next.page > para.page && i > 0) para.page = next.page;
  }
  return out;
}

const PLAIN = { styleName: "", size: null, bold: false, align: null, startsPage: false, blanks: 0, table: null };

const pictureOf = ({ id, page }: Graphic): BookPara => withPlace({ ...PLAIN, story: `picture-${id}`, inlines: [{ kind: "graphic", id, ornament: null }] }, page, null, true);

/** Finds a paragraph where its frame is printed, which tells apart words said more than once on the page. */
function placeInBox(para: StoryPara, frames: TextFrame[], print: PrintedPage[], offset: number, isTaken: (place: Place) => boolean): Place | null {
  const letters = lettersOf(textOf(para));
  if (letters.length < 2) return null;
  for (const { page, box } of frames) {
    const printed = print[page + offset];
    for (let at = printed?.letters.indexOf(letters) ?? -1; at >= 0; at = printed!.letters.indexOf(letters, at + 1)) {
      const [x, y] = [printed!.x[at]!, printed!.y[at]!];
      if (x >= box.x0 - NEAR_BOX && x <= box.x1 + NEAR_BOX && y >= box.y0 - NEAR_BOX && y <= box.y1 + NEAR_BOX && !isTaken({ page: page + offset, at })) return { page: page + offset, at };
    }
  }
  return null;
}
const NEAR_BOX = 12;

/** A story of its own on a page or two, its paragraphs by the page they are printed on. */
function placeApart(paragraphs: StoryPara[], frames: TextFrame[], print: PrintedPage[], offset: number): Map<number, Placed> {
  const boxes = new Map<number, Box>();
  for (const { page, box } of frames) if (!boxes.has(page)) boxes.set(page, box);
  const pages = [...boxes.keys()].sort((a, b) => a - b);
  const out = new Map<number, Placed>();
  // The same words said again are printed again.
  const taken = new Set<string>();
  const isTaken = ({ page: on, at }: Place): boolean => taken.has(`${on}:${at}`);
  let page = frames[0]!.page;
  for (const para of paragraphs) {
    let place: Place | null = placeInBox(para, frames, print, offset, isTaken);
    if (place) page = place.page - offset;
    for (const one of place ? [] : pages) {
      const number = one + offset;
      let found = print[number] && findPlace(print, textOf(para), { page: number, at: 0 }, 1);
      while (found?.page === number && isTaken(found)) found = findPlace(print, textOf(para), { page: number, at: found.at + lettersOf(textOf(para)).length }, 1);
      if (found?.page !== number) continue;
      place = found;
      page = one;
      break;
    }
    if (place) taken.add(`${place.page}:${place.at}`);
    const own = out.get(page) ?? { box: boxes.get(page)!, paragraphs: [] };
    own.paragraphs.push(withPlace(para, page, place, true));
    out.set(page, own);
  }
  return out;
}

/** All paragraphs in the order the book is read, those in frames of their own put into the running text by their places. */
function inOrder(flows: BookPara[][], placed: Map<number, Placed[]>, layout: Layout, isVertical: boolean, print: PrintedPage[]): BookPara[] {
  const running = new Map<number, BookPara[]>();
  for (const flow of [...flows].sort((a, b) => a[0]!.page - b[0]!.page)) {
    for (const para of flow) running.set(para.page, [...(running.get(para.page) ?? []), para]);
  }
  const boxes = new Map<number, Box>();
  const flowStories = new Set(flows.map((flow) => flow[0]!.story));
  for (const { story, page, box } of layout.frames) if (flowStories.has(story) && !boxes.has(page)) boxes.set(page, box);

  const out: BookPara[] = [];
  for (let page = 0; page < layout.pages.length; page += 1) {
    const text = running.get(page) ?? [];
    const { width } = layout.pages[page]!;
    const flow = boxes.get(page);
    const startOf = ({ place }: BookPara): number | null => {
      if (!place) return null;
      const { x, y } = print[place.page]!;
      return isVertical ? width - (x[place.at] ?? 0) : (y[place.at] ?? 0);
    };
    /** Before which paragraph of the running text a frame is read. */
    const before = (one: Placed): number => {
      const { box, paragraphs: [first] } = one;
      const isPicture = first?.story.startsWith("picture-");
      if (flow) {
        const shared = isVertical ? Math.min(box.x1, flow.x1) - Math.max(box.x0, flow.x0) : 0;
        if (shared > 0.5 * (box.x1 - box.x0)) {
          if (box.y1 <= flow.y0 + TOUCH) return 0;
          if (box.y0 >= flow.y1 - TOUCH) return text.length;
        }
      }
      // A picture the text runs around comes after the paragraphs of its page, so as not to part them.
      if (isPicture) return text.length;
      // A frame may begin well above its words, even above the title they follow; by the middle of a line, as others are told by its foot.
      const start = isVertical ? width - box.x1 : printedBox(one, print, 0.5).y0;
      const at = text.findIndex((para) => (startOf(para) ?? -Infinity) > start);
      return at < 0 ? text.length : at;
    };
    const apart = [...(placed.get(page) ?? [])].sort((a, b) => byReading(printedBox(a, print), printedBox(b, print), isVertical)).map((one) => ({ ...one, at: before(one) }));
    const own: BookPara[] = [];
    for (let i = 0; i <= text.length; i += 1) {
      for (const { at, paragraphs } of apart) if (at === i) own.push(...paragraphs);
      if (text[i]) own.push(text[i]!);
    }
    bindCaptions(own, apart);
    if (own[0]) {
      const isNew = own[0].isPlaced || own[0].startsPage || out.at(-1)?.story !== own[0].story;
      own[0] = { ...own[0], opensPage: isNew };
    }
    out.push(...own);
  }
  return out;
}

/** The part of a frame its text takes, as frames are often drawn far larger; `rise` is how much of its first line's height counts. */
function printedBox({ box, paragraphs }: Placed, print: PrintedPage[], rise = 1): Box {
  const spots = paragraphs.flatMap(({ place, size }) => (place ? [{ x: print[place.page]!.x[place.at]!, y: print[place.page]!.y[place.at]!, size: size ?? 0 }] : []));
  if (!spots.length || spots.length < paragraphs.length) return box;
  return { ...box, y0: Math.max(box.y0, Math.min(...spots.map(({ y, size }) => y - size * rise))), y1: Math.min(box.y1, Math.max(...spots.map(({ y }) => y))) };
}

const TOUCH = 2;

/** A caption that says which of the pictures around it is meant, as 左上｜. */
const SPOT = /^\s*[（(]?([上下左右中]{1,2})(?:圖|图)?[)）]?\s*[｜|︱:：]/;

/**
 * What a caption frame says of each picture around it, by where they stand: print sets them all at once, and an EPUB in
 * a row. Null unless every label tells its own picture from the others.
 */
function bySpot(lines: BookPara[], pictures: Placed[]): Map<Placed, BookPara[]> | null {
  const [x0, x1] = [Math.min(...pictures.map(({ box }) => box.x0)), Math.max(...pictures.map(({ box }) => box.x1))];
  const [y0, y1] = [Math.min(...pictures.map(({ box }) => box.y0)), Math.max(...pictures.map(({ box }) => box.y1))];
  const isAt = ({ box }: Placed, side: string): boolean => {
    const [across, down] = [box.x0 + box.x1 - x0 - x1, box.y0 + box.y1 - y0 - y1];
    return side === "左" ? across < -TOUCH : side === "右" ? across > TOUCH : side === "上" ? down < -TOUCH : side === "下" && down > TOUCH;
  };
  const out = new Map<Placed, BookPara[]>();
  const told = new Set<Placed>();
  let own: BookPara[] | null = null;
  for (const line of lines) {
    const sides = SPOT.exec(textOf(line))?.[1];
    if (sides) {
      const meant = pictures.filter((picture) => [...sides].every((side) => isAt(picture, side)));
      if (!meant.length || meant.some((picture) => told.has(picture))) return null;
      for (const picture of meant) told.add(picture);
      own = [];
      out.set(meant.at(-1)!, own);
    }
    if (!own) return null;
    own.push(line);
  }
  return out;
}

/** Puts the caption of each picture right after it, and one that several share after the last. */
function bindCaptions(own: BookPara[], apart: Placed[]): void {
  const isPicture = ({ paragraphs: [first] }: Placed): boolean => first?.story.startsWith("picture-") ?? false;
  const taken = new Set<Placed>();
  for (const { box, paragraphs } of apart.filter(isPicture)) {
    const caption = captionOf(box, apart.filter((one) => !isPicture(one) && !taken.has(one)));
    if (!caption) continue;
    taken.add(caption);
    own.splice(own.indexOf(caption.paragraphs[0]!), caption.paragraphs.length);
    const isShared = caption.paragraphs.filter((para) => SPOT.test(textOf(para))).length > 1;
    const last = isShared ? own.map((para) => para.story.startsWith("picture-")).lastIndexOf(true) : own.indexOf(paragraphs[0]!);
    const each = isShared ? bySpot(caption.paragraphs, apart.filter(isPicture)) : null;
    if (each) for (const [picture, lines] of each) own.splice(own.indexOf(picture.paragraphs[0]!) + 1, 0, ...lines);
    else own.splice(last + 1, 0, ...caption.paragraphs);
    for (const para of caption.paragraphs) para.isCaption = true;
  }
}

function infosOf(paragraphs: BookPara[]): ParaInfo[] {
  return paragraphs.map((para, index): ParaInfo => ({
    index,
    text: textOf(para).trim(),
    styleId: para.styleName,
    styleName: para.styleName,
    headingLevel: 0,
    fontSizePt: para.size,
    bold: para.bold,
    centered: para.align === "align-center",
    pageBreakBefore: para.opensPage || para.startsPage,
    inTable: para.table !== null,
    hasImage: para.inlines.some(({ kind }) => kind === "graphic"),
  }));
}

function readItems(unread: Set<string>, paragraphs: BookPara[], notes: Map<string, StoryPara[]>, contents: Set<number>, numberOf: (page: number) => number | null): ReportItem[] {
  const items: ReportItem[] = [];
  if (unread.size) {
    items.push({ level: "yellow", code: "idml-unread", message: "INDD 內有未支援的內容，沒有輸出，請核對", detail: [...unread].join(", ") });
  }
  const missing = paragraphs.flatMap(({ inlines }) => inlines.flatMap((one) => (one.kind === "note" && !notes.get(one.id)?.length ? [one.id] : [])));
  const labels = paragraphs.filter(({ isLabelUnsure }, index) => isLabelUnsure && !contents.has(index));
  if (labels.length) {
    items.push({
      level: "yellow", code: "label-with-text", message: `有 ${labels.length} 段用定位點把標籤和內文分開，EPUB 沒有分段，請核對`,
      detail: labels.map((para) => `PDF 第 ${numberOf(para.page) ?? "?"} 頁：${textOf(para).trim().slice(0, 40)}`).join("\n"),
      pages: [...new Set(labels.flatMap(({ page }) => numberOf(page) ?? []))].sort((a, b) => a - b),
    });
  }
  if (missing.length) items.push({ level: "red", code: "note-without-text", message: `有 ${missing.length} 個註號找不到註釋內容` });
  const used = new Set([...paragraphs, ...[...notes.values()].flat()].flatMap(({ inlines }) => inlines.flatMap((one) => (one.kind === "note" ? [one.id] : []))));
  const loose = [...notes].filter(([id, body]) => !used.has(id) && body.length);
  if (loose.length) {
    items.push({ level: "red", code: "note-without-reference", message: `有 ${loose.length} 條註釋在正文找不到註號`, detail: loose.map(([, body]) => textOf(body[0]!).slice(0, 40)).join("\n") });
  }
  return items;
}
