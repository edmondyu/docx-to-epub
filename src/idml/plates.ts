import type { ImageProcessor, ImageRef, ReportItem } from "../types.js";
import type { PdfSource, Raster } from "../tables/pdf.js";
import { agreed, isLabelled, likeJudged, type Shown } from "./alike.js";
import { OFTEN, type PageCandidates } from "./candidates.js";
import { pagesOf } from "./lists.js";
import { cutter, isPale, isPhotograph, isPlainPaper, pictureFile, picturesOn, scaled, type Without } from "./capture.js";
import { isSame, captionsOf, largerOf, partOf, settle, type Judged } from "./judge.js";
import { areaOf, around, clipped, grown, overlap, shifted } from "./layout.js";
import { imprintOf } from "./imprint.js";
import { isLetteringAt } from "./lettering.js";
import { originsOf, type Origin } from "./origins.js";
import { PROBE_MIN, hiddenIn, lettersOf, ownersOf } from "./print.js";
import { CUT, wordsOn } from "./openers.js";
import { asOne, lappedIn, photographIn } from "./lapped.js";
import { byReading } from "./order.js";
import { shownImages } from "./pictures.js";
import { slotOf } from "./picture-places.js";
import type { BookPara, IdmlBook } from "./read.js";
import { remembered } from "./remember.js";
import { isStepped } from "./steps.js";
import { textOf } from "./stories.js";
import { isAloneOnTint } from "./tinted-page.js";
import { isWithin, printedAt, type Mark } from "./untold.js";
import type { Box } from "./types.js";

/** A page shown to a model, with its reply as it came, null when none did. */
export interface JudgedPage {
  page: PageCandidates;
  reply: unknown;
  /** Whether the page was not taken at all, so that asking again is of no use. */
  isRefused?: true;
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
  /** Whether what is drawn as shapes was left out of it. */
  isImageOnly: boolean;
  /** The paragraphs that say what it is of, which go under it. */
  caption: number[];
  /** The paragraphs drawn in it, which leave the running text for its alternative text. */
  words: number[];
  /** Whether it is a table, which stands where its rows did unless it `isLoose`. */
  isTable?: boolean;
  /** Whether its cells are in frames that may be read apart, so that it goes where print has it. */
  isLoose?: boolean;
}

export interface Plates {
  plates: Plate[];
  /** The pages of the PDF whose every candidate is in the book or told of here. */
  settled: Set<number>;
  /** What was left out for someone to look at. */
  unsure: number;
  /** The pages with that, or with what is taken for decoration and is not small. */
  left: number[];
  report: ReportItem[];
}

const FULL = 0.6;
/** A picture of the whole page takes this much of it. */
const WHOLE = 0.9;
/** A page of running text has more letters than this, whatever its folio and head. */
const FEW_LETTERS = 20;
/** A picture this much of which is an image has nothing else to lose when only images are drawn. */
const IMAGE = 0.5;
/** A frame of text this much of which is within a picture stands in it. */
const TOUCH = 0.1;
/** Words of a picture longer than this together are text to read, and stay so. */
const WORDS_MAX = 60;
/** But a diagram may have more, in so many frames of its own, none of them longer than that. */
const DIAGRAM_MAX = 600;
const DIAGRAM_FRAMES = 6;
/** How far from what is drawn a label of it may stand. */
const BESIDE = 24;
const CAPTION_MAX = 200;
/** Pixels to the point are enough to tell plain paper from a picture. */
const PAPER_SCALE = 0.5;
const SENTENCES = /[。！？!?].*[。！？!?]/s;
/** And as many show the thinnest lines of a drawing. */
const LINE_SCALE = 2;
/** A page with a title and nothing else has no more letters than this. */
const OPENER_LETTERS = 40;
/** Pixels to the point are enough to tell a photograph from a pattern. */
const PHOTO_SCALE = 1;
/** What the text says of a picture that has no caption. */
const SPOKEN_OF = /[上下左右前後后附本此見见][一]?[頁页]?(?:圖|图|相片|照片)|(?:圖|图)[一二三四五六七八九十\d]/u;
/** A side shorter than this, in points, is that of a mark or a sign. */
const MARK = 24;
/** Of its page, what is taken for decoration must take this much to be told of page by page. */
const NOTICED = 0.1;

type Why = "lettering" | "unsure" | "no-reply" | "not-taken" | "table" | "taken" | "cut" | "words" | "blank" | "no-page";
const WHY: Record<Why, string> = {
  lettering: "同頁的字是圖形，EPUB 沒有收入，所以這個也沒有放入",
  unsure: "AI 沒有把握",
  "no-reply": "AI 服務暫時未能回應，圖片可能沒有放入，請稍後再轉一次",
  "not-taken": "這一頁不能交給 AI 判斷，再轉一次也一樣，圖片可能沒有放入，請對照 PDF 核對",
  table: "表格，未能從 PDF 擷取，文字保留在正文",
  taken: "和已放入的圖重疊",
  cut: "跨頁圖，PDF 分在兩頁",
  "no-page": "INDD 沒有這一頁",
  words: "圖和文字未能分開",
  blank: "在 PDF 的位置是空白",
};

/** What is told of a page, or of a picture on several. */
interface Row {
  numbers: number[];
  text: string;
  /** The places of the picture, where it is on several. */
  group?: Shown[];
}

const linesOf = (rows: Row[]): string => [...new Set(rows.map(({ numbers, text }) => `PDF 第 ${pagesOf(numbers).join("、")} 頁：${numbers.length > 1 ? "同一幅圖，" : ""}${text}`))].join("\n");

/** What pages were found to be, as drawing one takes long and no choice changes it. */
const looked = new WeakMap<IdmlBook, Map<number, Promise<boolean>>>();
const isPaper = (book: IdmlBook, pdf: PdfSource, number: number, trim: Box): Promise<boolean> =>
  remembered(looked, book, number, async () => isPlainPaper(await pdf.render(number, PAPER_SCALE), scaled(trim, PAPER_SCALE)));

/** Which boxes of a page have all there is on its one tint. */
const tinted = new WeakMap<IdmlBook, Map<string, Promise<boolean>>>();

/** Which boxes of a page look like photographs. */
const photographs = new WeakMap<IdmlBook, Map<string, Promise<boolean>>>();

/** Which boxes of a page are pale all over. */
const pales = new WeakMap<IdmlBook, Map<string, Promise<boolean>>>();

/** Cuts out the pictures a model chose, numbered on from `count`, beside the tables and the pictures with names, the whole pages and the pictures that are in the book already; `titles` are the paragraphs that stay in the text whatever it says. */
export async function cutPlates(book: IdmlBook, pdf: PdfSource, processor: ImageProcessor, judged: JudgedPage[], titles: Set<number>, count: number, known: { tables?: Plate[]; whole?: Mark[]; framed?: { page: number; box: Box }[] } = {}): Promise<Plates> {
  const { paragraphs, print, match, layout, contents } = book;
  const cut = cutter(book, pdf, processor);
  const plates: Plate[] = [];
  const settled = new Set<number>();
  const kept: number[] = [];
  // Before the first title and after an imprint that ends the text there are only a title page, the papers of the binding and such.
  const firstTitle = paragraphs.find((_, index) => titles.has(index))?.page ?? -1;
  const lastText = paragraphs.reduce((last, para) => (textOf(para).trim() ? Math.max(last, para.page) : last), -1);
  const isEnded = [...imprintOf(book)].some((index) => paragraphs[index]!.page === lastText);
  const papers: Row[] = [];
  const pale: Row[] = [];
  const low: Row[] = [];
  const lapped: number[] = [];
  const unsure: Row[] = [];
  const wordy: Row[] = [];
  const overruled: Row[] = [];
  const keptAfterAll = new Set<Shown[]>();
  const decoration: { large: Row[]; openers: Row[]; small: number[] } = { large: [], openers: [], small: [] };
  const taken = new Set(known.tables?.flatMap(({ words }) => words));
  const flowing = new Set(paragraphs.filter((para) => !para.isPlaced && textOf(para).trim()).map(({ story }) => story));
  /** The pages with running text that the PDF has no letters of, while it may have those of the rest. */
  const outlined = new Set(paragraphs.filter((para) => !para.place && flowing.has(para.story) && lettersOf(textOf(para)).length >= PROBE_MIN).map(({ page: on }) => on));
  const owners = ownersOf(paragraphs, print);
  const origins = new Map<number, Map<number, Origin>>();
  const originOf = (at: number, i: number): Origin => {
    const own = origins.get(at) ?? originsOf(book, at, owners.get(at));
    origins.set(at, own);
    return own.get(i) ?? "file";
  };
  /** Whether a paragraph can be taken from where it stands, `own` being all that goes with it: out of a frame of its own, or with the whole of its story. */
  const isFree = (index: number, own: number[] = []): boolean => {
    const para = paragraphs[index]!;
    return (para.isPlaced || (own.length > 0 && paragraphs.every((other, at) => other.story !== para.story || own.includes(at) || !textOf(other).trim()))) && para.table === null && !para.isCaption && !titles.has(index) && !contents.has(index) && !taken.has(index) && !para.inlines.some(({ kind }) => kind === "note" || kind === "graphic");
  };

  /** Whether a page has no text of its own: nothing at all, or lines of the printed contents alone. */
  const isBarePage = (at: number): boolean => wordsOn(paragraphs, at).every((index) => contents.has(index));
  const isSpokenOf = (at: number): boolean => paragraphs.some((para) => Math.abs(para.page - at) <= 1 && SPOKEN_OF.test(textOf(para)));

  const isOpenerAt = ({ printed, at }: { printed: (typeof print)[number]; at: number }): boolean => printed.letters.length <= OPENER_LETTERS && paragraphs.some((para, index) => titles.has(index) && para.page === at);
  const { judged: same, groups, differing } = await agreed(pdf, judged, await likeJudged(book, pdf, judged), ({ number }) => {
    const own = print.flatMap((printed, at) => (printed.number === number ? [{ printed, at: at - match.offset }] : []));
    return own.every(({ at }) => at < firstTitle) || own.some(isOpenerAt);
  });
  /** The place of a picture on several pages, among all of its own. */
  const groupOf = (page: PageCandidates, id: string): Shown[] | undefined => groups.find((group) => group.some((shown) => shown.page.number === page.number && shown.one.id === id));
  let noted = 0;
  /** Notes what is left out, once for a picture on several pages. */
  const note = (rows: Row[], page: PageCandidates, ids: string[], text: string): void => {
    noted += 1;
    const group = ids.map((id) => groupOf(page, id)).find((one) => one);
    const row = group && rows.find((one) => one.group === group && one.text === text);
    if (row) row.numbers.push(page.number);
    else rows.push({ numbers: [page.number], text, ...(group && { group }) });
  };

  for (const { page: offered, reply, isRefused } of same) {
    const { number } = offered;
    const shown = [...(known.tables ?? []).map((one) => printedAt(book, one)), ...(known.whole ?? [])].filter((one) => one.number === number);
    // All that is drawn about a picture with names was joined to it, so what is larger is only its ground. A table may be within a picture.
    const labelled = (known.tables ?? []).filter(({ isTable }) => !isTable).map((one) => printedAt(book, one)).filter((one) => one.number === number);
    const candidates = offered.candidates.map((one) => (isWithin({ number, box: one.box }, shown) ? { ...one, isTaken: true } : one));
    const page = { ...offered, candidates };
    const [told, small] = [plates.length + noted, decoration.small.length];
    const result = settle(page, reply, isRefused);
    const byId = new Map(candidates.map((one) => [one.id, one]));
    const doubt = (why: Why, ids: string[]): void => note(unsure, offered, ids, WHY[why]);
    settled.add(number);
    const texts = candidates.filter(({ kind }) => kind === "text");
    const drawings = await picturesOn(book, pdf, number);
    const images = shownImages({ layout, print, offset: match.offset }, number, drawings?.images ?? []);
    const halves = print.flatMap((printed, at) => (printed.number === number && layout.pages[at - match.offset] ? [{ printed, at: at - match.offset, own: layout.pages[at - match.offset]! }] : []));

    const isOutside = halves.length > 0 && halves.every(({ at }) => at < firstTitle || (isEnded && at > lastText));
    const isBlankOutside = isOutside && halves.every(({ printed }) => !printed.letters.length);
    const pageArea = areaOf(page.trim);
    if (isBlankOutside) {
      const whole = result.judged.filter(({ box }) => overlap(box, page.trim) >= WHOLE * pageArea);
      // A photograph of a whole page may stand there too.
      if (whole.length && await isPaper(book, pdf, number, page.trim)) {
        result.judged = result.judged.filter((one) => !whole.includes(one));
        papers.push({ numbers: [number], text: "整頁單色" });
      }
    }
    const lines = book.lettering.flatMap((line) => (line.number === number ? [line.box] : []));
    // A title page drawn as shapes goes in as one, as part of it would say but the name of the author.
    if (isBlankOutside && lines.length && result.judged.length) {
      const chosen = new Set(result.judged.flatMap(({ parts }) => parts));
      const all = candidates.filter(({ id, kind, box, isTaken }) => kind !== "text" && (chosen.has(id) || (!isTaken && areaOf(box) < FULL * pageArea)));
      if (all.length) result.judged = [{ ...result.judged[0]!, kind: "logo", parts: all.map(({ id }) => id), box: all.map(({ box }) => box).reduce(around), caption: [], words: [] }];
      result.decoration = result.decoration.filter((id) => !all.some((one) => one.id === id));
      const isMerged = (ids: string[]): boolean => ids.every((id) => all.some((one) => one.id === id));
      result.unsure = result.unsure.filter(({ ids }) => !isMerged(ids));
      result.refused = result.refused.filter(({ one }) => !isMerged(one.parts));
    }
    // A pale picture on a page with nothing to read is its ground, whatever a model calls it.
    if (halves.length && halves.every(({ at }) => isBarePage(at) && !isSpokenOf(at))) {
      const named = [
        ...[...result.judged, ...result.refused.map(({ one }) => one)].map(({ parts, box, caption, words }) => ({ ids: parts, box, isTold: caption.length + words.length > 0 })),
        ...[...result.unsure.map(({ ids }) => ids), ...result.decoration.map((id) => [id])].map((ids) => ({ ids, box: ids.map((id) => byId.get(id)!.box).reduce(around), isTold: false })),
      ];
      const grounds = new Set<string>();
      let raster: Raster | undefined;
      const isPaleAt = (box: Box): Promise<boolean> => remembered(pales, book, [number, ...Object.values(box)].join(), async () => isPale((raster ??= await pdf.render(number, LINE_SCALE)), scaled(box, LINE_SCALE)));
      for (const { ids, box, isTold } of named) {
        if (isTold || areaOf(box) < NOTICED * pageArea || isLetteringAt(box, lines) || !(await isPaleAt(box))) continue;
        for (const id of ids) grounds.add(id);
        note(pale, offered, ids, `約佔版面 ${Math.round((100 * areaOf(box)) / pageArea)}%`);
      }
      const isLeft = (ids: string[]): boolean => !ids.every((id) => grounds.has(id));
      result.judged = result.judged.filter(({ parts }) => isLeft(parts));
      result.refused = result.refused.filter(({ one }) => isLeft(one.parts));
      result.unsure = result.unsure.filter(({ ids }) => isLeft(ids));
      result.decoration = result.decoration.filter((id) => !grounds.has(id));
    }
    // Cut out by itself, a small drawing on a page of one tint would be a patch of that tint on white.
    let drawn: Raster | undefined;
    /** What is cut out with its page, and how coarse it is by itself. */
    let onTint: { one: Judged; low: string | null } | undefined;
    const [only, ...others] = result.judged;
    const [half, ...rest] = halves;
    if (only && !others.length && areaOf(only.box) < FULL * pageArea && half && !rest.length && !texts.length && !half.printed.letters.length
      && isBarePage(half.at) && !layout.frames.some(({ page: on, story }) => on === half.at && flowing.has(story))) {
      const isAlone = await remembered(tinted, book, [number, ...Object.values(only.box)].join(), async () => isAloneOnTint((drawn ??= await pdf.render(number, PHOTO_SCALE)), scaled(page.trim, PHOTO_SCALE), scaled(only.box, PHOTO_SCALE)));
      // A code to scan is read, and shown as large as in print, only by itself.
      const own = isAlone ? await cut(number, only.box) : null;
      if (own && !own.isCode) {
        onTint = { one: { ...only, box: grown(page.trim, -CUT) }, low: own.low };
        result.judged = [onTint.one];
      }
    }
    const isBare = halves.every(({ printed }) => printed.letters.length <= OPENER_LETTERS);
    const isIn = (line: Box, { box }: Judged): boolean => overlap(box, line) > 0.5 * areaOf(line);
    /** Whether it is but the lesser of the lettering a page such as that of the title has, the rest of which is left out. */
    const isSomeLettering = (one: Judged): boolean => {
      if (!isBare || isBlankOutside || one.parts.some((id) => byId.get(id)!.kind === "picture") || !lines.some((line) => isIn(line, one))) return false;
      return areaOf(one.box) < lines.filter((line) => !result.judged.some((other) => isIn(line, other))).reduce((sum, line) => sum + areaOf(line), 0);
    };

    const ready = new Map<Judged, (at: number) => Plate>();
    const make = async (one: Judged): Promise<Why | null> => {
      // One the reply counts as its own may stand right outside what is drawn, but is left where the text comes between.
      const isOwn = isLabelled(one.kind) && texts.some(({ id, box }) => one.words.includes(id) && overlap(box, one.box) <= 0.5 * areaOf(box) && overlap(box, grown(one.box, BESIDE)) > 0.5 * areaOf(box));
      return isOwn && !(await cutOutOf(one, BESIDE)) ? null : cutOutOf(one, 0);
    };
    const cutOutOf = async (one: Judged, beside: number): Promise<Why | null> => {
      if (isSomeLettering(one)) return "lettering";
      const { box: drawn, kind, parts, caption, words: named } = one;
      if (!halves.some(({ printed: { left, top }, own }) => overlap(drawn, { x0: left, y0: top, x1: left + own.width, y1: top + own.height }) > 0)) return "no-page";
      const hasLabels = isLabelled(kind);
      // Labels that go up the steps of a drawing stand out of it, and are of it all the same.
      const beyond = kind === "diagram" ? texts.filter(({ id, box }) => named.includes(id) && overlap(box, grown(drawn, BESIDE)) > 0) : [];
      const isSteps = isStepped(book, beyond.flatMap((one) => one.paragraphs.map((index) => paragraphs[index]!)));
      const inside = isSteps ? beyond : texts.filter((one) => overlap(one.box, hasLabels && named.includes(one.id) ? grown(drawn, beside) : drawn) > 0.5 * areaOf(one.box));
      // A label that sticks out is of the picture as a whole.
      const least = hasLabels ? clipped([drawn, ...inside.map((one) => one.box)].reduce(around), page.trim) : drawn;
      if (inside.some((one) => one.paragraphs.some((index) => paragraphs[index]!.table !== null))) return "table";
      // Where text runs through the picture and the PDF has no letters, it is printed as outlines, as shapes.
      const isTextPage = halves.some(({ printed: { left, top, letters }, at }) => (letters.length < FEW_LETTERS || outlined.has(at)) && layout.frames.some(({ story, page: on, box: frame }) => {
        const own = shifted(frame, left, top);
        return on === at && flowing.has(story) && overlap(own, least) > TOUCH * areaOf(own);
      }));
      const isOutlined = isTextPage || inside.some((one) => one.paragraphs.some((index) => !paragraphs[index]!.place));
      /** The paragraphs with letters printed within a box, and what other letters there are. */
      const printedIn = (box: Box): Set<number | Origin> => new Set(halves.flatMap(({ printed: own, at }): (number | Origin)[] => {
        const { x, y, left, top } = own;
        const isHidden = hiddenIn(own, images, drawings);
        return x.flatMap((across, i): (number | Origin)[] => {
          if (across + left <= box.x0 || across + left >= box.x1 || y[i]! + top <= box.y0 || y[i]! + top >= box.y1) return [];
          const owner = owners.get(at + match.offset)?.get(i);
          if (owner !== undefined) return [owner];
          const origin = originOf(at + match.offset, i);
          return origin === "again" || (origin === "head" && isHidden(i)) ? [] : [origin];
        });
      }));
      const printed = printedIn(least);
      // The whole of each label shows, unless the letters of something else stand that near.
      const known = new Set<number | Origin>([...printed, ...inside.flatMap((one) => one.paragraphs)]);
      const box = !hasLabels ? least : inside.reduce((all, { whole = all }) => {
        const larger = clipped(around(all, whole), page.trim);
        return [...printedIn(larger)].every((one) => known.has(one)) ? larger : all;
      }, least);
      const isPrinted = printed.size > 0;
      let words: number[] = [];
      let without: Without | undefined;
      const hasImage = parts.some((id) => byId.get(id)!.kind === "picture");
      // A reply may name a picture whole and by its half, of which only what is not in the larger counts.
      const bySize = parts.map((id) => byId.get(id)!).sort((a, b) => areaOf(b.box) - areaOf(a.box));
      const imageArea = bySize.reduce((sum, { box: own, image = 0 }, i) => sum + image * Math.max(0, areaOf(own) - bySize.slice(0, i).reduce((within, larger) => within + overlap(larger.box, own), 0)), 0);
      const isImage = imageArea >= IMAGE * areaOf(least);
      if (hasLabels) {
        // Its labels are drawn with it, so none may be said again in the text.
        words = inside.flatMap((one) => one.paragraphs);
        // What the reply does not count as its own may be a text for itself.
        if (isTextPage || inside.some(({ id }) => !named.includes(id) && !caption.includes(id))) return "words";
        const said = words.map((index) => textOf(paragraphs[index]!).trim());
        const frames = new Map<string, number>();
        words.forEach((index, i) => frames.set(paragraphs[index]!.story, (frames.get(paragraphs[index]!.story) ?? 0) + said[i]!.length));
        const isDiagram = kind === "diagram" && frames.size >= DIAGRAM_FRAMES && Math.max(...frames.values()) <= WORDS_MAX;
        if (!words.every((index) => isFree(index, words)) || said.join("").length > (isDiagram || isSteps ? DIAGRAM_MAX : WORDS_MAX) || said.some((text) => SENTENCES.test(text))) return "words";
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
      const found = without && drawings;
      if (found && (without === "text" ? found.hasDrawnText : found.hasDrawnMask)) return "words";
      const { data, low: size, isCode, code } = await cut(number, box, without, one === onTint?.one ? "page" : words.length ? "labelled" : "picture");
      if (!data) return "blank";
      const coarse = one === onTint?.one ? onTint.low : size;
      if (coarse) low.push({ numbers: [number], text: coarse });
      const under = caption.map((id) => byId.get(id)!).filter((one) => !inside.includes(one) && one.text.length <= CAPTION_MAX && one.paragraphs.every((index) => isFree(index))).flatMap((one) => one.paragraphs);
      for (const index of [...words, ...under]) taken.add(index);
      // Of a spread, the page most of it is on, or the first read when it takes both.
      const shares = halves.map((half) => {
        const { left, top } = half.printed;
        return { half, share: overlap(box, { x0: left, y0: top, x1: left + half.own.width, y1: top + half.own.height }) / (half.own.width * half.own.height) };
      });
      const { half, share } = shares.filter((one) => one.share > 0.5 * Math.max(...shares.map((other) => other.share))).sort((a, b) => a.half.at - b.half.at)[0]!;
      const { left, top } = half.printed;
      ready.set(one, (at) => ({
        image: { ...pictureFile(at, data), ...(words.length && { hasWords: true }), ...(isCode && { isCode, code }) },
        page: half.at, box: shifted(box, -left, -top), isFull: share >= FULL, isImageOnly: without === "all-but-images", caption: under, words,
      }));
      return null;
    };
    const isPhoto = (box: Box): Promise<boolean> => remembered(photographs, book, [number, ...Object.values(box)].join(), async () => isPhotograph((drawn ??= await pdf.render(number, PHOTO_SCALE)), scaled(box, PHOTO_SCALE)));
    /** Whether the text of the page stands on it. */
    const isGround = ({ share, text }: { share: number; text: string }): boolean => share * halves.length >= FULL && !!text;
    /** Whether it dresses the page: its ground, or the half of that of a spread, a mark, or what is on page after page. */
    const isDress = (id: string): boolean => {
      const one = byId.get(id)!;
      const { box, repeats, share } = one;
      return isGround(one) || (halves.length > 1 && share * halves.length >= FULL && candidates.some((other) => other.kind !== "text" && isGround(other) && areaOf(other.box) > areaOf(box) && isSame(other.box, box)))
        || Math.min(box.x1 - box.x0, box.y1 - box.y0) < MARK || Math.max(repeats, groupOf(offered, id)?.length ?? 0) >= OFTEN;
    };
    // Those that print lays over each other are one picture, whether a model takes them for one or not, as what one covers of the other would else be nowhere.
    const isChosen = new Set(result.judged.flatMap(({ parts }) => parts));
    const passed = candidates.filter(({ id, kind, isCut, isTaken }) => kind === "picture" && !isCut && !isTaken && !isChosen.has(id) && !isDress(id)).map((one): Judged => ({ kind: "photo", parts: [one.id], box: one.box, caption: [], words: [] }));
    const photos = result.judged.filter(({ kind, box }) => kind === "photo" && areaOf(box) < FULL * pageArea);
    const extentOf = ({ box }: Judged): Box => photographIn(box, images);
    const members = new Map<Judged, Judged[]>();
    const real: Judged[] = [];
    if (photos.length) for (const one of lappedIn([...photos, ...passed], extentOf).flat()) if (photos.includes(one) || (await isPhoto(one.box))) real.push(one);
    for (const group of lappedIn(real, extentOf).filter((all) => all.some((one) => photos.includes(one)))) {
      const whole = asOne(group);
      const isOfText = ({ id, box, paragraphs: own }: (typeof texts)[number]): boolean => !whole.caption.includes(id) && !own.every((index) => paragraphs[index]!.isCaption)
        && overlap(box, whole.box) > TOUCH * areaOf(box) && !group.some((one) => overlap(box, one.box) > 0.5 * areaOf(box));
      if (group.filter(({ caption }) => caption.length).length > 1 || texts.some(isOfText)) {
        lapped.push(number);
        continue;
      }
      members.set(whole, group);
      const at = result.judged.findIndex((one) => group.includes(one));
      result.judged = result.judged.flatMap((one, i) => (i === at ? [whole] : group.includes(one) ? [] : [one]));
    }
    // What a larger one shows too waits for it, and is wanted only when that cannot be cut out.
    const larger = new Map(result.judged.map((one) => [one, largerOf(one, result.judged)]));
    const refused: { one: Judged; reason: Why }[] = [...result.refused];
    for (const one of [...result.judged].sort((a, b) => larger.get(a)!.length - larger.get(b)!.length)) {
      const isWithinOther = larger.get(one)!.some((other) => ready.has(other));
      const reason = isWithinOther ? "taken" : await make(one);
      const group = members.get(one)?.filter((other) => !passed.includes(other));
      if (reason && !isWithinOther && group) {
        // Each by itself is better than none.
        lapped.push(number);
        result.judged = result.judged.flatMap((other) => (other === one ? group : [other]));
        for (const each of group) {
          const why = await make(each);
          if (why) refused.push({ one: each, reason: why });
        }
      } else if (reason) refused.push({ one, reason });
      else if (group) {
        result.decoration = result.decoration.filter((id) => !one.parts.includes(id));
        result.unsure = result.unsure.filter(({ ids }) => !ids.every((id) => one.parts.includes(id)));
      }
    }
    // What the reply leaves out may be there only within a picture that did not go in, and a photograph is not left out on the word of a model, which may say otherwise the next time.
    const inBook = candidates.filter(({ isTaken }) => isTaken).map(({ box }) => box);
    const shownBoxesOf = (): Box[] => [...inBook, ...[...ready.keys()].map(({ box }) => box)];
    const isShown = (id: string): boolean => shownBoxesOf().some((box) => isSame(box, byId.get(id)!.box));
    const isBeside = (text: Box, box: Box): boolean => overlap(text, grown(box, BESIDE)) > 0;
    /** Whether it has a caption that is of no picture in the book. */
    const hasCaption = (box: Box): boolean => texts.some((one) => one.paragraphs.some((index) => paragraphs[index]!.isCaption) && isBeside(one.box, box) && !shownBoxesOf().some((other) => isBeside(one.box, other)));
    const tables = result.unsure.filter(({ reason }) => reason === "table").map(({ ids }) => ids.map((id) => byId.get(id)!.box).reduce(around));
    const doubted = new Set(result.unsure.flatMap(({ ids, reason }) => (reason === "unsure" ? ids : [])));
    // Named together with one that the book has, a photograph is whole without it, which half a diagram is not.
    const named = new Map(result.refused.flatMap(({ one, reason }) => (reason === "taken" && !isLabelled(one.kind) ? one.parts.map((id): [string, Judged] => [id, one]) : [])));
    const rescued = new Set<string>();
    const left = candidates.filter(({ id, kind, isCut, isTaken }) => kind === "picture" && !isCut && !isTaken && (doubted.has(id) || named.has(id) || result.decoration.includes(id)));
    for (const { id, box, share } of left.sort((a, b) => areaOf(b.box) - areaOf(a.box))) {
      if (isShown(id) || isDress(id) || tables.some((table) => isSame(table, box))) continue;
      // Of one the book has in part, the rest is wanted whatever it looks like.
      const part = refused.flatMap(({ one, reason }) => (reason === "taken" ? (partOf(one, id, candidates) ?? []) : []))[0];
      const group = groupOf(offered, id);
      // On several pages, each says the same but for its caption.
      if (!part && !(!group && hasCaption(box)) && !(await isPhoto(box))) continue;
      const one: Judged = part ?? { kind: "photo", parts: [id], box, caption: captionsOf(box, candidates.filter(({ kind }) => kind === "picture"), named.get(id)?.caption ?? [], candidates), words: [] };
      const reason = await make(one);
      result.decoration = result.decoration.filter((other) => other !== id);
      if (reason) {
        if (!part && !doubted.has(id) && !named.has(id)) doubt(reason, [id]);
        continue;
      }
      const next = result.judged.findIndex((other) => byReading(box, other.box, book.isVertical) < 0);
      result.judged.splice(next < 0 ? result.judged.length : next, 0, one);
      rescued.add(id);
      if (part || named.has(id)) continue;
      note(overruled, offered, [id], `約佔版面 ${Math.round(share * 100)}%`);
      if (group) keptAfterAll.add(group);
    }
    // What is there by its parts is not told of as left out.
    for (const { ids, reason } of result.unsure) if (reason !== "unsure" || !ids.every(isShown)) doubt(reason, ids);
    for (const { one, reason } of refused) {
      const parts = candidates.filter(({ id }) => partOf(one, id, candidates));
      if (one.parts.some((id) => rescued.has(id)) && one.parts.every(isShown)) continue;
      if (reason !== "taken" || !parts.length || !parts.every(({ id }) => isShown(id))) doubt(reason, one.parts);
    }
    // They go in as the reply reads them, whichever was cut out first.
    for (const cutOut of result.judged.flatMap((one) => ready.get(one) ?? [])) {
      const plate = cutOut(count + plates.length + 1);
      plates.push(plate);
      kept.push(number);
    }
    // Words of a file are in no paragraph, so those of what is taken for decoration are nowhere else.
    const lost = halves.map(({ printed: { letters, x, y, left, top }, at }) => letters.split("").filter((_, i) => {
      const isIn = ({ x0, y0, x1, y1 }: Box): boolean => x[i]! + left > x0 && x[i]! + left < x1 && y[i]! + top > y0 && y[i]! + top < y1;
      return result.decoration.some((id) => isIn(byId.get(id)!.box)) && ![...ready.keys()].some(({ box }) => isIn(box)) && owners.get(at + match.offset)?.get(i) === undefined && originOf(at + match.offset, i) === "file";
    }).join("")).join("");
    if (lost) wordy.push({ numbers: [number], text: `「${lost.length > WORDS_MAX ? `${lost.slice(0, WORDS_MAX)}⋯⋯` : lost}」` });
    for (const id of result.decoration) {
      const one = byId.get(id)!;
      // A spread offered whole and by its pages is one thing, and so is what was cut out with its names already.
      if ([...result.judged, ...labelled].some(({ box }) => overlap(box, one.box) >= 0.9 * Math.min(areaOf(box), areaOf(one.box)))) continue;
      // Told of as lettering.
      if (!one.image && isLetteringAt(one.box, lines)) continue;
      if (one.share >= NOTICED) note(decoration.large, offered, [id], `約佔版面 ${Math.round(one.share * 100)}%`);
      else decoration.small.push(number);
    }
    // What stands with a title alone on its page is seldom there for nothing.
    const isOpener = halves.some(isOpenerAt);
    const hasOwn = [...book.pictures.values()].some(({ pages }) => halves.some(({ at }) => pages.includes(at)));
    if (isOpener && !hasOwn && decoration.small.length > small && plates.length + noted === told) decoration.openers.push({ numbers: [number], text: "章名頁" });
  }

  const report: ReportItem[] = [];
  const add = (level: ReportItem["level"], code: string, message: string, rows: Row[]): void => {
    if (rows.length) report.push({ level, code, message, detail: linesOf(rows), pages: pagesOf(rows.flatMap(({ numbers }) => numbers)) });
  };
  const counted = (list: number[]): Row[] => pagesOf(list).map((number) => ({ numbers: [number], text: `${list.filter((one) => one === number).length} 張` }));
  add("yellow", "pictures-judged", `有 ${kept.length} 張圖片由 AI 判斷後放入 EPUB，請核對圖片、圖說和位置`, counted(kept));
  add("yellow", "pictures-overruled", `有 ${overruled.length} 張圖片 AI 認為是裝飾或沒有把握，但看來是相片或有圖說，所以仍放入 EPUB，請核對；如不需要，請自行刪去`, overruled);
  add("yellow", "pictures-alike", `有 ${differing.length} 幅圖在多頁重複出現，AI 在各頁的判斷不同，已統一處理，請核對`, differing.map(({ shown, isKept }) => ({ numbers: shown.map(({ page }) => page.number), text: isKept || keptAfterAll.has(shown) ? "全部當作圖片" : "全部當作裝飾" })));
  add("yellow", "pictures-outside", `有 ${papers.length} 頁在正文之前或版權頁之後，整頁幾乎是單一顏色而沒有文字，應是襯紙，沒有放入 EPUB；如需要，請自行補圖`, papers);
  add("green", "pictures-pale", `有 ${pale.length} 幅淡色的圖印在沒有正文的頁，應是襯底，沒有放入 EPUB；如需要，請自行補圖`, pale);
  add("yellow", "pictures-unsure", `有 ${unsure.length} 個圖片沒有放入 EPUB，請按頁碼核對；如需要，請自行補圖`, unsure);
  add("yellow", "pictures-decoration", `AI 認為有 ${decoration.large.length} 個較大的圖案是裝飾，沒有放入 EPUB，請按頁碼核對`, decoration.large);
  add("yellow", "decoration-words", `有 ${wordy.length} 頁的圖案被 AI 當作裝飾，沒有放入 EPUB，但圖中有字，請核對；如需要，請自行補上`, wordy);
  add("yellow", "opener-decoration", `有 ${decoration.openers.length} 頁章名頁的插圖沒有放入 EPUB（AI 認為是裝飾），請按頁碼核對`, decoration.openers);
  if (decoration.small.length) report.push({ level: "green", code: "small-decoration", message: `AI 認為有 ${decoration.small.length} 個細小圖案是裝飾，沒有放入 EPUB`, detail: linesOf(counted(decoration.small)), pages: pagesOf(decoration.small) });
  add("yellow", "pictures-lapped", `有 ${pagesOf(lapped).length} 頁的相片互相遮疊，但各有圖說或中間有文字，所以分開放入 EPUB；被遮去的部分不會顯示，請核對，如有原圖請更換`, pagesOf(lapped).map((one) => ({ numbers: [one], text: "相片互相遮疊" })));
  add("yellow", "judged-low-resolution", `由 AI 判斷放入的圖片有 ${low.length} 張解像度偏低，放大會不清晰；如有原圖，請更換`, low);
  return { plates, settled, unsure: unsure.length, left: pagesOf([...unsure, ...decoration.large].flatMap(({ numbers }) => numbers)), report };
}

/** Before which group of `order`, the paragraphs as they are read, a picture stands. */
export function placeOf({ page, box, isFull }: Plate, order: number[][], { paragraphs, layout, pictures, print, match, isVertical, upright }: IdmlBook, isTitle: (group: number[]) => boolean, imprint: Set<number>): number {
  const pageOf = (group: number[]): number => paragraphs[group[0]!]!.page;
  const numberOf = (at: number): number | undefined => print[at + match.offset]?.number;
  const same = order.findIndex((group) => pageOf(group) === page);
  // An imprint that ends the book comes after pictures of later pages.
  const next = same >= 0 ? same : order.findIndex((group) => pageOf(group) >= page);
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

  const all = order.map((group) => paragraphs[group[0]!]!);
  const slot = slotOf(box, page, all, { layout, print, offset: match.offset, isVertical, upright });
  /** Where a picture beside it is, or a frame none of whose words are found in print. */
  const boxOf = ({ story, isPicture, inlines }: BookPara): Box | undefined => {
    const [first] = inlines;
    if (first?.kind === "graphic" && pictures.has(first.id)) return pictures.get(first.id)!.box;
    return isPicture ? undefined : layout.frames.find((one) => one.story === story && one.page === page)?.box;
  };
  const isBefore = (para: BookPara): boolean => {
    const own = boxOf(para);
    return !!own && byReading(own, box, isVertical) < 0;
  };
  let at = slot ?? next;
  if (slot === null) for (let i = next; i < end; i += 1) if (!all[i]!.isPlaced || isBefore(all[i]!)) at = i + 1;
  // Of several in one place, the first is read first.
  while (at < end && all[at]!.isPicture && isBefore(all[at]!)) at += 1;
  // A picture before it keeps its caption.
  while (at > next && at < end && paragraphs[order[at]![0]!]!.isCaption) at += 1;
  // The mark of a publisher stays within the imprint, and what stands over a title that opens its page is of its chapter.
  const isInImprint = order.slice(next, end).every(([index]) => imprint.has(index!));
  return Math.max(at, isInImprint ? next + 1 : title === 0 ? afterTitle : next);
}
