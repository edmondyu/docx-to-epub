import { append } from "./lists.js";
import { around, overlap, type Layout } from "./layout.js";
import { lettersOf, reachIn, type PrintedPage } from "./print.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";
import { byReading } from "./order.js";
import type { Box, Graphic } from "./types.js";

/** Where the text of a book is printed. */
export interface Printed {
  layout: Pick<Layout, "frames" | "pages">;
  print: PrintedPage[];
  offset: number;
  /** Whether the lines of most of it are upright. */
  isVertical: boolean;
  /** The stories whose lines are, as a page may be set the other way. */
  upright: ReadonlySet<string>;
}

/** A picture shares this much of the narrower one's width with the column it stands in. */
const IN_COLUMN = 0.5;
/** A letter may stand this far outside its frame, in points. */
const OUT = 6;
/** One whose first line is no further than this from the top of a picture, to the size of its letters, begins beside it. */
const LEVEL = 1.5;
/** So much larger than what follows it, a line is a title. */
const LARGER = 1.1;
/** A title in bold is no longer than this. */
const TITLE_LETTERS = 30;
/** One lower than so many lines is no letter or sign among the words. */
const TALL = 2.5;

/** So many letters tell where a paragraph ends. */
const LAST = 4;

type Range = [from: number, to: number];
const shared = (a: Range, b: Range): number => Math.min(a[1], b[1]) - Math.max(a[0], b[0]);

/** What the lines of a page follow each other along, and what they run along, both growing as it is read. */
const waysOf = (isVertical: boolean): { along: (box: Box) => Range; across: (box: Box) => Range } =>
  isVertical ? { along: ({ x0, x1 }) => [-x1, -x0], across: ({ y0, y1 }) => [y0, y1] } : { along: ({ y0, y1 }) => [y0, y1], across: ({ x0, x1 }) => [x0, x1] };

interface Start {
  /** Which of the paragraphs it is. */
  index: number;
  /** Where its first line stands along the page, by the middle of the line. */
  line: number;
  size: number;
  /** The column it is in. */
  column: Range;
  frame: Box;
}

/** Whether the lines of a page are upright, by most of its letters. */
function isUpright(page: number, paragraphs: BookPara[], { isVertical, upright }: Printed): boolean {
  let [down, all] = [0, 0];
  for (const para of paragraphs) {
    if (para.page !== page || para.isPicture || para.isCaption) continue;
    const { length } = lettersOf(textOf(para));
    all += length;
    if (upright.has(para.story)) down += length;
  }
  return all ? down * 2 > all : isVertical;
}

/** Where each paragraph that begins on a page does so. */
function startsOn(page: number, paragraphs: BookPara[], { layout, print, offset, isVertical }: Printed): Start[] {
  const { along, across } = waysOf(isVertical);
  const frames = layout.frames.filter((one) => one.page === page);
  return paragraphs.flatMap((para, index) => {
    const { place, story, size } = para;
    if (para.page !== page || para.isPicture || para.isCaption) return [];
    const own = frames.filter((one) => one.story === story);
    if (!place) {
      // Where its letters are not found, its frame tells, if it has one of its own.
      const [frame, ...more] = para.isPlaced && lettersOf(textOf(para)) ? own : [];
      return frame && !more.length ? [{ index, line: along(frame.box)[0] + (size ?? 0) / 2, size: size ?? 0, column: across(frame.box), frame: frame.box }] : [];
    }
    if (place.page !== page + offset) return [];
    const [x, y] = [print[place.page]!.x[place.at]!, print[place.page]!.y[place.at]!];
    const frame = own.find(({ box }) => x >= box.x0 - OUT && x <= box.x1 + OUT && y >= box.y0 - OUT && y <= box.y1 + OUT) ?? (own.length === 1 ? own[0] : undefined);
    if (!frame) return [];
    const [from, to] = across(frame.box);
    const { columns = 1 } = frame;
    const width = (to - from) / columns;
    const at = Math.max(0, Math.min(columns - 1, Math.floor(((isVertical ? y : x) - from) / width)));
    return [{ index, line: isVertical ? -x : y - (size ?? 0) / 2, size: size ?? 0, column: [from + at * width, from + (at + 1) * width] as Range, frame: frame.box }];
  });
}

/** Whether a line is the title of what follows it, being larger, or bold and no sentence. */
const isOver = (line: BookPara, next: BookPara): boolean =>
  (line.size ?? 0) >= LARGER * (next.size ?? 0) || (line.bold && !next.bold && lettersOf(textOf(line)).length <= TITLE_LETTERS && !/[。！？!?]\s*$/.test(textOf(line)));

/**
 * Before which of some paragraphs, as they are read, a picture stands on a page of print: after the last one that begins ahead of it, or level with it, in its column.
 * Null where no paragraph begins on that page beside, above or below it.
 */
export function slotOf(box: Box, page: number, paragraphs: BookPara[], printed: Printed): number | null {
  const isVertical = isUpright(page, paragraphs, printed);
  const { along, across } = waysOf(isVertical);
  const all = startsOn(page, paragraphs, { ...printed, isVertical });
  const own = across(box);
  const isAlong = ({ column }: Start): boolean => shared(column, own) > IN_COLUMN * Math.min(column[1] - column[0], own[1] - own[0]);
  if (!all.length) return null;
  const over = all.filter(isAlong);
  const [from, to] = along(box);
  const first = (starts: Start[]): number => Math.min(...starts.map(({ index }) => index));
  const after = (starts: Start[]): number => (starts.length ? Math.max(...starts.map(({ index }) => index)) + 1 : first(all));
  if (!over.length) {
    // In a frame where no paragraph begins, it is read with that frame. One that others stand on has none of the text of the page.
    const host = printed.layout.frames.find((one) => one.page === page && shared(across(one.box), own) > IN_COLUMN * (own[1] - own[0]) && shared(along(one.box), [from, to]) > 0 && !all.some(({ frame }) => overlap(frame, one.box) > 0))?.box;
    if (host) return after(all.filter(({ frame }) => byReading(frame, host, isVertical) < 0));
    // Upright lines go on under a picture that is over all of them.
    const isBeyond = ({ frame }: Start): boolean => shared(along(frame), [from, to]) > IN_COLUMN * Math.min(to - from, frame.x1 - frame.x0);
    if (isVertical && all.every(isBeyond)) return own[1] <= Math.min(...all.map(({ column }) => column[0])) + OUT ? first(all) : after(all);
  }
  // One in the margin goes by all the lines beside it.
  const starts = over.length ? over : all;
  const isUnder = isVertical ? isUnderText(box, page, starts, printed) : null;
  // Upright lines are read down to a picture under them before it is seen, and one over them is seen first.
  const within = starts.filter(({ line }) => line > from && line < to).sort((a, b) => a.index - b.index);
  if (within.length && isUnder !== null) {
    if (!isUnder) return within[0]!.index;
    const { index } = within.at(-1)!;
    return goesOn(paragraphs[index]!, page, printed) ? index : index + 1;
  }
  const before = starts.filter(({ line, size }) => line < from + LEVEL * size);
  if (!before.length) return first(starts);
  const last = Math.max(...before.map(({ index }) => index));
  const [title, next] = [paragraphs[last]!, paragraphs[last + 1]];
  // It does not part a title from the text that begins beside it.
  const isBeside = starts.some(({ index, line }) => index === last + 1 && line < to);
  return isBeside && isOver(title, next!) ? last + 2 : last + 1;
}

/**
 * Whether some of the upright lines within the width of a picture stand over it, or else under it, by where there are more letters; null where there are none.
 */
function isUnderText(box: Box, page: number, starts: Start[], { print, offset }: Printed): boolean | null {
  const { x, y } = print[page + offset]!;
  let [over, under] = [0, 0];
  y.forEach((at, i) => {
    if (x[i]! <= box.x0 || x[i]! >= box.x1 || !starts.some(({ frame }) => x[i]! > frame.x0 - OUT && x[i]! < frame.x1 + OUT && at > frame.y0 - OUT && at < frame.y1 + OUT)) return;
    if (at < box.y0) over += 1;
    else if (at > box.y1) under += 1;
  });
  return over || under ? over >= under : null;
}

/** Whether a paragraph leads on to what is after it, by its last sign or as it goes on over the page. */
function goesOn(para: BookPara, page: number, { print, offset }: Printed): boolean {
  const { place } = para;
  if (/[：:]\s*$/.test(textOf(para))) return true;
  if (place?.page !== page + offset) return false;
  const text = lettersOf(textOf(para));
  // Some letters within it may not be those of print, so its last ones tell.
  return reachIn(print, place, para) < text.length && !print[place.page]!.letters.includes(text.slice(-LAST), place.at);
}

/** A picture, or several with one caption, and that caption. */
interface Unit {
  own: BookPara[];
  page: number;
  box: Box;
}

const idIn = ({ inlines }: BookPara): string | undefined => inlines.flatMap((one) => (one.kind === "graphic" ? [one.id] : []))[0];

/** Puts each picture between the paragraphs that print has it between, whatever paragraph it is anchored in, with its caption. */
export function settlePictures(paragraphs: BookPara[], pictures: ReadonlyMap<string, Graphic>, pictureOf: (graphic: Graphic) => BookPara, printed: Printed): BookPara[] {
  const units: Unit[] = [];
  let open: BookPara[] = [];
  const close = (): void => {
    const known = open.flatMap((para) => pictures.get(idIn(para) ?? "") ?? []);
    if (known.length && known.length === open.filter(({ isPicture }) => isPicture).length && known.every(({ page }) => page === known[0]!.page)) units.push({ own: open, page: known[0]!.page, box: known.map(({ box }) => box).reduce(around) });
    open = [];
  };
  paragraphs.forEach((para, at) => {
    if (!para.isPicture && !(para.isCaption && open.length)) return close();
    // Pictures share the caption after the last of them, and those without one are each on its own.
    const run = paragraphs.slice(at).findIndex((one) => !one.isPicture);
    const hasCaption = run >= 0 && !!paragraphs[at + run]?.isCaption;
    if (para.isPicture && (open.some(({ isCaption }) => isCaption) || !hasCaption)) close();
    open.push(para);
  });
  close();

  // Those anchored in a paragraph have no caption of theirs yet.
  const anchored = new Map<BookPara, Graphic[]>();
  for (const para of paragraphs) {
    if (para.isPicture || para.table !== null || para.look.mark) continue;
    for (const one of para.inlines) {
      const graphic = one.kind === "graphic" && !one.isFigure && !one.inLine && one.ornament === null ? pictures.get(one.id) : undefined;
      if (graphic?.isInText && !graphic.isLetter && graphic.box.y1 - graphic.box.y0 > TALL * (para.size ?? 0)) append(anchored, para, graphic);
    }
  }

  const moving = new Set(units.flatMap(({ own }) => own));
  let out = paragraphs.filter((para) => !moving.has(para));
  /** Where one that no paragraph tells of stays: after what it was after. */
  const stays = ({ own: [first] }: Unit): number => {
    let at = paragraphs.indexOf(first!) - 1;
    while (at >= 0 && !out.includes(paragraphs[at]!)) at -= 1;
    return at < 0 ? 0 : out.indexOf(paragraphs[at]!) + 1;
  };
  const boxes = new Map<BookPara, Pick<Unit, "page" | "box">>();
  for (const [para, graphics] of anchored) {
    const isAlone = !lettersOf(textOf(para));
    for (const graphic of graphics) {
      const rest = isAlone ? out.filter((one) => one !== para) : out;
      const slot = slotOf(graphic.box, graphic.page, rest, printed);
      // It is written before the paragraph it is anchored in.
      if (slot === null || slot === out.indexOf(para)) {
        if (isAlone) boxes.set(para, graphic);
        continue;
      }
      const own = Object.assign(pictureOf(graphic), isAlone && { startsPage: para.startsPage, blanks: para.blanks });
      para.inlines = para.inlines.filter((one) => one.kind !== "graphic" || one.id !== graphic.id);
      units.push({ own: [own], page: graphic.page, box: graphic.box });
      // Signs that stand with it, or what calls for a note, are still to be read.
      if (isAlone && para.inlines.every((one) => one.kind === "break" || one.kind === "gap" || (one.kind === "text" && !one.text.trim()))) out = rest;
    }
  }
  for (const unit of units.sort((a, b) => a.page - b.page || byReading(a.box, b.box, printed.isVertical))) {
    let at = slotOf(unit.box, unit.page, out, printed) ?? stays(unit);
    // Of several in one place, the first is read first.
    for (let seen = out[at]; seen && boxes.get(seen)?.page === unit.page && byReading(boxes.get(seen)!.box, unit.box, printed.isVertical) <= 0; seen = out[at]) at += 1;
    out.splice(at, 0, ...unit.own);
    for (const para of unit.own) boxes.set(para, unit);
  }
  // The first on a page is what opens it.
  const opening = new Set(paragraphs.filter(({ opensPage }) => opensPage).map(({ page }) => page));
  const seen = new Set<number>();
  return out.map((para, i) => {
    // Text that only goes on from the page before opens none, though a picture that did is now after it.
    const isOpening = para.isPicture || para.opensPage || para.isPlaced || para.startsPage || para.story !== out[i - 1]?.story;
    const opensPage = opening.has(para.page) && !seen.has(para.page) && isOpening;
    if (isOpening) seen.add(para.page);
    return para.opensPage === opensPage ? para : Object.assign(para, { opensPage });
  });
}

