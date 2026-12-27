import { around } from "./layout.js";
import { lettersOf, reachIn, type PrintedPage } from "./print.js";
import type { BookPara } from "./read.js";
import { gapped, textOf } from "./stories.js";
import type { Box, Inline } from "./types.js";

/** What stands in a frame of its own on a page. */
export interface Placed {
  box: Box;
  paragraphs: BookPara[];
}

/** Which of two frames is read first: from the top, or from the right where text is set vertically. */
export function byReading(a: Box, b: Box, isVertical: boolean): number {
  if (isVertical) {
    const shared = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    return shared > 0.5 * Math.min(a.x1 - a.x0, b.x1 - b.x0) ? a.y0 - b.y0 : b.x1 - a.x1;
  }
  const shared = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return shared > 0.5 * Math.min(a.y1 - a.y0, b.y1 - b.y0) ? a.x0 - b.x0 : a.y0 - b.y0;
}

/** The part of a frame its text takes, as frames are often drawn far larger; `rise` is how much of its first line's height counts. */
export function printedBox({ box, paragraphs }: Placed, print: PrintedPage[], rise = 1): Box {
  const spots = paragraphs.flatMap((para) => {
    const { place, size } = para;
    if (!place) return [];
    const { y } = print[place.page]!;
    const own = y.slice(place.at, place.at + Math.max(1, reachIn(print, place, para)));
    return [{ y0: y[place.at]! - (size ?? 0) * rise, y1: own.reduce((most, one) => Math.max(most, one)) }];
  });
  if (!spots.length || spots.length < paragraphs.length) return box;
  return { ...box, y0: Math.max(box.y0, Math.min(...spots.map(({ y0 }) => y0))), y1: Math.min(box.y1, Math.max(...spots.map(({ y1 }) => y1))) };
}

/** What two frames may share and still stand apart, in points. */
export const TOUCH = 2;
/** The words over a column have at most this many letters, and so does a label. */
const HEAD = 15;
const LABEL = 12;
/** So few labels in a row may only happen to stand beside something. */
const LABELS_MIN = 3;
/** The share of the labels that must have something on their line. */
const ALIGNED = 0.8;
/** Labels stand nearer than this to what they are of, to the size of their letters, and columns of their own further apart. */
const GUTTER = 2.5;
/** Of the labels' height, what stands beside them takes this much at the least. */
const BESIDE = 0.5;
/** A frame that shares this much of the narrower one's width stands over it, not beside it. */
const OVER = 0.5;
/** Lines less than this apart, to the size of their letters, are one. */
const LINE = 0.6;

/** Letters a line has on average at the least where it may be more than a label or an amount. */
const LINES = 5;

type Span = (one: Placed) => [from: number, to: number];

/** Parts frames where nothing stands between them along a way. */
function parted(own: Placed[], span: Span): Placed[][] {
  const out: Placed[][] = [];
  let end = -Infinity;
  for (const one of [...own].sort((a, b) => span(a)[0] - span(b)[0])) {
    const [from, to] = span(one);
    if (from >= end - TOUCH && end < to) out.push([one]);
    else out.at(-1)!.push(one);
    end = Math.max(end, to);
  }
  return out;
}

const lengthOf = ({ paragraphs }: Placed): number => paragraphs.reduce((sum, para) => sum + lettersOf(textOf(para)).length, 0);
const isWords = ({ paragraphs }: Placed): boolean => paragraphs.every((para) => !para.isPicture && para.table === null && para.inlines.every(({ kind }) => kind === "text" || kind === "break"));
/** Whether it may be the words over a column. */
const isHead = (one: Placed): boolean => isWords(one) && one.paragraphs.length === 1 && lengthOf(one) <= HEAD;

/**
 * The frames of a page in the order they are read, a column to its end before the next, and labels each with what stands on its line.
 * `isUnsure` tells that some may be either.
 */
export function inReadingOrder(all: Placed[], print: PrintedPage[], isVertical: boolean): { order: Placed[]; isUnsure: boolean } {
  const boxes = new Map<Placed, Box>();
  const boxOf = (one: Placed): Box => {
    const known = boxes.get(one) ?? printedBox(one, print);
    boxes.set(one, known);
    return known;
  };
  /** The way lines follow each other, and the way they run. */
  const along: Span = (one) => (isVertical ? [-boxOf(one).x1, -boxOf(one).x0] : [boxOf(one).y0, boxOf(one).y1]);
  const across: Span = (one) => (isVertical ? [one.box.y0, one.box.y1] : [boxOf(one).x0, boxOf(one).x1]);
  let isUnsure = false;

  const isOver = (one: Placed, column: Placed): boolean => Math.min(across(one)[1], across(column)[1]) > Math.max(across(one)[0], across(column)[0]);
  const lineOf = ({ place }: BookPara): number | null => (!place ? null : isVertical ? -print[place.page]!.x[place.at]! : print[place.page]!.y[place.at]!);
  const isLined = (one: Placed): boolean => isWords(one) && one.paragraphs.every((para) => lineOf(para) !== null);
  const areLabels = (one: Placed): boolean => one.paragraphs.length >= LABELS_MIN && isLined(one) && one.paragraphs.every((para) => lettersOf(textOf(para)).length <= LABEL);

  /** Whether each of a row of frames is the head of a column under it, which have no labels beside them. */
  const areHeads = (row: Placed[], under: Placed[] | undefined): boolean =>
    !!under && row.length > 1 && !under.some((one) => areLabels(one) && !row.some((head) => isOver(head, one))) && row.every((one) => isHead(one) && under.some((other) => Math.abs(across(other)[0] - across(one)[0]) <= TOUCH)) && parted([...row, ...under], across).length >= row.length;

  /** Joins labels with what stands on their lines in the columns after them, null when nothing does. */
  const inRows = (labels: Placed, others: Placed[]): { rows: Placed; columns: Placed[] } | null => {
    const lines = labels.paragraphs.map((para) => ({ at: lineOf(para)!, near: (para.size ?? 10) * LINE, own: [para] }));
    const [from, to] = along(labels);
    const columns: Placed[] = [];
    for (const one of others.filter((other) => across(other)[0] >= across(labels)[1] - TOUCH).sort((a, b) => across(a)[0] - across(b)[0])) {
      if (Math.min(to, along(one)[1]) - Math.max(from, along(one)[0]) < BESIDE * (to - from) || !isLined(one)) continue;
      const found = one.paragraphs.map((para) => ({ para, line: lines.filter(({ at, near }) => at <= lineOf(para)! + near).at(-1) }));
      const met = new Set(found.flatMap(({ para, line }) => (line && Math.abs(line.at - lineOf(para)!) <= line.near ? [line] : [])));
      if (found.some(({ line }) => !line) || met.size < ALIGNED * lines.length) break;
      if (across(one)[0] - across(columns.at(-1) ?? labels)[1] > GUTTER * (labels.paragraphs[0]!.size ?? 10)) {
        isUnsure ||= !columns.length;
        break;
      }
      columns.push(one);
      for (const { para, line } of found) line!.own.push(para);
    }
    if (!columns.length) return null;
    // Lines as long as those beside them may be of two columns, as a poem's.
    if ([labels, ...columns].every((one) => lengthOf(one) >= LINES * one.paragraphs.length)) {
      isUnsure = true;
      return null;
    }
    return { rows: { box: [labels, ...columns].map(({ box }) => box).reduce(around), paragraphs: lines.map(({ own }) => joinedPara(own)) }, columns };
  };

  const isAbove = ({ box: a }: Placed, { box: b }: Placed): boolean => a !== b && a.y1 <= b.y0 + TOUCH && Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > OVER * Math.min(a.x1 - a.x0, b.x1 - b.x0);
  const sorted = (own: Placed[]): Placed[] => {
    const rest = [...own].sort((a, b) => byReading(boxOf(a), boxOf(b), isVertical));
    if (!isVertical) return rest;
    // Three frames may each come before the next by two, so what stands over another is read first whatever is beside them.
    const out: Placed[] = [];
    while (rest.length) out.push(...rest.splice(Math.max(0, rest.findIndex((one) => !rest.some((other) => isAbove(other, one)))), 1));
    return out;
  };

  const bands: { own: Placed[]; hasHeads: boolean }[] = [];
  for (const own of parted(all, along)) {
    const last = bands.at(-1);
    if (last && areHeads(last.own, own)) {
      // A table may have a head over its labels too, while a list that says its own amounts is whole without the next.
      if (own.some((one) => areLabels(one) && !one.paragraphs.some((para) => /\d/.test(lettersOf(textOf(para)))) && inRows(one, own.filter((other) => other !== one)))) isUnsure = true;
      last.own.push(...own);
      last.hasHeads = true;
    } else bands.push({ own, hasHeads: false });
  }
  const order: Placed[] = [];
  for (const { own, hasHeads } of bands) {
    if (hasHeads) {
      order.push(...parted(own, across).flatMap(sorted));
      continue;
    }
    let rest = own;
    for (const labels of sorted(own).filter(areLabels)) {
      const found = rest.includes(labels) ? inRows(labels, rest.filter((one) => one !== labels)) : null;
      if (!found) continue;
      const { rows, columns } = found;
      rest = [...rest.filter((one) => one !== labels && !columns.includes(one)), rows];
      // The heads of a table's columns are a row too.
      const heads = order.slice(-columns.length);
      if (columns.length > 1 && heads.length === columns.length && heads.every((one, i) => isHead(one) && isOver(one, columns[i]!))) {
        order.splice(-columns.length, columns.length, { box: heads.map(({ box }) => box).reduce(around), paragraphs: [joinedPara(heads.flatMap(({ paragraphs }) => paragraphs))] });
      }
    }
    order.push(...sorted(rest));
  }
  return { order, isUnsure };
}

/** Several paragraphs as one, their words kept apart. */
const joinedPara = (own: BookPara[]): BookPara => ({ ...own[0]!, charStyle: own.every((one) => one.charStyle === own[0]!.charStyle) ? own[0]!.charStyle : undefined, inlines: gapped(own), cells: own });

/** What an imprint calls whoever made the book, and what else it tells, before each on its line. */
const IMPRINT_LABEL = /^(?:作者|著者|原著|編著|编著|譯者|译者|作|著|譯|译|繪|绘|撰文|文字|插[圖图畫画]|繪[圖畫]|攝影|摄影|照片|[責责]任?[編编][輯辑]|(?:執行|特約|美術|文字|行政|总|總|主|副)?[編编][輯辑]?|[編编]輯?|校[對对訂订]|(?:封面|書籍|书籍|美術|裝幀|装帧|內頁|内页|內文|版面|排版)*(?:設計|设计|插[圖图]|[裝装][幀帧]|排版|攝影|製作)|封面|統籌|策劃|策划|監製|发行人|發行人?|出版(?:者|社|人|發行|日期|地|統籌)?|總?經銷商?|總?代理|印[刷製制裝务務]+|承印|製作|地址|電話|电话|傳真|传真|電郵|电邮|電子郵件|網[址站]|网址|臉書|郵寄地址|聯絡|查詢|定價|定价|[售書]價|書號|书号|國際(?:標準)?書號|国际(?:标准)?书号|ISBN|版次|[初再一二三四五六七八九十]版(?:[一二三四五六七八九十]刷)?|日期|[圖图][書书]分[類类]|分類|法律顧問|author|translator|editor|design(?:er)?|publisher|published|printer|printed|address|tel(?:ephone)?|fax|e-?mail|website|price)$/i;
const isImprintLabel = (text: string): boolean => IMPRINT_LABEL.test(text.replace(/[\s：:｜|]+/g, ""));

/** The lines of a paragraph that breaks part, each with where it is printed, and with those next to it that only have signs. */
function linesOf(para: BookPara, print: PrintedPage[]): { line: BookPara; signs: { before: BookPara[]; after: BookPara[] } }[] {
  if (!para.inlines.some(({ kind }) => kind === "break")) return [{ line: para, signs: { before: [], after: [] } }];
  const parts = para.inlines.reduce<Inline[][]>((sum, one) => {
    if (one.kind === "break") sum.push([]);
    else sum.at(-1)!.push(one);
    return sum;
  }, [[]]);
  const out: ReturnType<typeof linesOf> = [];
  let before: Inline[] = [];
  let first: BookPara[] = [];
  parts.forEach((inlines, i) => {
    const { place } = para;
    const at = place && before.length ? { ...place, at: place.at + reachIn(print, place, { inlines: before }) } : place;
    before = [...before, ...inlines];
    const line: BookPara = { ...para, inlines, place: at, lineSizes: undefined, isLine: true, ...(i && { startsPage: false, blanks: 0 }) };
    if (lettersOf(textOf({ inlines }))) {
      out.push({ line, signs: { before: first, after: [] } });
      first = [];
    } else if (inlines.some((one) => one.kind !== "text" || one.text.trim())) (out.at(-1)?.signs.after ?? first).push(line);
  });
  return out.length ? out : [{ line: para, signs: { before: [], after: [] } }];
}

/**
 * Joins what an imprint calls each of its lines with what it says there, where the two are in columns of their own, however far apart these are:
 * in two frames, or in one or in the running `text` of the page. Tells which way the lines run too, which may not be that of the book.
 * Null where there is no such pair.
 */
export function imprintRows(all: Placed[], text: BookPara[], print: PrintedPage[], upright: ReadonlySet<string>): { placed: Placed[]; text: BookPara[]; isVertical: boolean } | null {
  const flow: Placed = { box: { x0: 0, y0: 0, x1: 0, y1: 0 }, paragraphs: text };
  const runs = [flow, ...all].filter((one) => one.paragraphs.length && isWords(one) && one.paragraphs.every(({ place }) => place));
  /** Where a line stands among the others, and where on its way it begins. */
  const spot = ({ place, story }: BookPara): [line: number, start: number] => {
    const [x, y] = [print[place!.page]!.x[place!.at]!, print[place!.page]!.y[place!.at]!];
    return upright.has(story) ? [-x, y] : [y, x];
  };
  const near = (para: BookPara): number => (para.size ?? 10) * LINE;
  /** What each line was cut from, with the lines of signs beside it. */
  const cutFrom = new Map<BookPara, { para: BookPara; count: number } & ReturnType<typeof linesOf>[number]["signs"]>();
  /** Lines as they are read: those of a paragraph that are still all there, one after another, are that paragraph. */
  const readAs = (lines: BookPara[]): BookPara[] => {
    const read: BookPara[] = [];
    for (let i = 0; i < lines.length;) {
      const from = cutFrom.get(lines[i]!);
      if (from && lines.slice(i, i + from.count).filter((one) => cutFrom.get(one)?.para === from.para).length === from.count) {
        read.push(from.para);
        i += from.count;
        continue;
      }
      const line = lines[i]!;
      const known = [line, ...(line.cells ?? [])].flatMap((one) => cutFrom.get(one) ?? []);
      read.push(...known.flatMap(({ before }) => before), line, ...known.flatMap(({ after }) => after));
      i += 1;
    }
    return read;
  };
  const columns = runs.flatMap((run) => {
    const own: BookPara[][] = [];
    const cut = run.paragraphs.flatMap((one) => {
      const lines = linesOf(one, print);
      for (const { line, signs } of lines) cutFrom.set(line, { para: one, count: lines.length, ...signs });
      return lines.map(({ line }) => line);
    });
    for (const para of cut) {
      const last = own.at(-1)?.at(-1);
      if (last && spot(para)[0] > spot(last)[0] - near(para)) own.at(-1)!.push(para);
      else own.push([para]);
    }
    return own.map((lines) => ({ run, lines }));
  });
  const isLabels = (own: BookPara[]): boolean => own.length >= LABELS_MIN && own.every((para) => lettersOf(textOf(para)).length <= LABEL) && own.filter((para) => isImprintLabel(textOf(para))).length * 2 > own.length;
  for (const labels of columns.filter(({ lines }) => isLabels(lines))) {
    const own = labels.lines;
    const [found] = columns.filter((one) => one !== labels && upright.has(one.lines[0]!.story) === upright.has(own[0]!.story)).map((one) => {
      const beside = one.lines.map((para) => own.findIndex((label) => Math.abs(spot(label)[0] - spot(para)[0]) <= near(label) && spot(para)[1] > spot(label)[1]));
      return { ...one, beside, met: new Set(beside.filter((at) => at >= 0)).size };
    }).sort((one, other) => other.met - one.met);
    if (!found || found.met < LABELS_MIN || found.met < ALIGNED * own.length) continue;
    // Each line that has a label is said after it, and those with nothing beside them stay where they are among the others.
    const rows: BookPara[] = [];
    let next = 0;
    found.lines.forEach((para, i) => {
      const at = found.beside[i]!;
      while (next < own.length && (at < 0 ? spot(own[next]!)[0] < spot(para)[0] - near(para) : next < at)) rows.push(own[next++]!);
      const isFirst = at === next;
      if (isFirst) next += 1;
      rows.push(isFirst ? joinedPara([own[at]!, para]) : para);
    });
    rows.push(...own.slice(next));
    const moved = [labels, found];
    if (moved.some(({ lines }) => lines[0]!.startsPage)) rows[0] = { ...rows[0]!, startsPage: true };
    const host = moved.find(({ run }) => run === flow) ?? labels;
    /** What is left of a run, with the rows in the place of what was first moved from their host. */
    const settled = (run: Placed): BookPara[] => {
      const isIn = moved.some((one) => one.run === run);
      if (!isIn) return run.paragraphs;
      const first = columns.find((one) => one.run === host.run && moved.some(({ lines }) => lines === one.lines))!;
      return readAs(columns.filter((one) => one.run === run).flatMap((one) => [...(run === host.run && one === first ? rows : []), ...(moved.some(({ lines }) => lines === one.lines) ? [] : one.lines)]));
    };
    return {
      isVertical: upright.has(own[0]!.story), text: settled(flow),
      placed: all.map((one) => ({ box: one === host.run ? around(labels.run.box, found.run.box) : one.box, paragraphs: settled(one) })).filter(({ paragraphs }) => paragraphs.length),
    };
  }
  return null;
}

/** Nothing but signs that lead from what is before each to what is after it. */
export const ARROWS = /^[\s←-↓⇐-⇓⇦-⇩➔➜➡]+$/;

/** Puts frames printed on a line of the text that has only arrows between those arrows, as the steps they lead from and to. */
export function betweenArrows(own: BookPara[], placed: Placed[], frames: { story: string; box: Box }[], print: PrintedPage[], isVertical: boolean): void {
  for (const arrows of own.filter((para) => ARROWS.test(textOf(para)) && para.inlines.every(({ kind }) => kind === "text"))) {
    const at = own.indexOf(arrows);
    const isStory = (para: BookPara): boolean => para.story === arrows.story && para.place !== null;
    const [before, after] = [own.slice(0, at).filter(isStory).at(-1), own.slice(at + 1).find(isStory)];
    const host = frames.find((one) => one.story === arrows.story)?.box;
    if (!before || !after || !host) continue;
    const down = ({ x, y }: PrintedPage, i: number): number => (isVertical ? -x[i]! : y[i]!);
    const from = down(print[before.place!.page]!, before.place!.at + Math.max(1, reachIn(print, before.place!, before)) - 1);
    const to = down(print[after.place!.page]!, after.place!.at);
    const steps = placed.filter((one) => {
      if (!isWords(one) || one.paragraphs.includes(arrows) || !one.paragraphs.every((para) => own.includes(para))) return false;
      const [x, y] = [(one.box.x0 + one.box.x1) / 2, (one.box.y0 + one.box.y1) / 2];
      const line = isVertical ? -x : y;
      return x > host.x0 && x < host.x1 && y > host.y0 && y < host.y1 && line > from && line < to;
    }).sort((a, b) => (isVertical ? a.box.y0 - b.box.y0 : a.box.x0 - b.box.x0));
    const [run] = arrows.inlines;
    const signs = [...textOf(arrows).replace(/\s/g, "")];
    if (run?.kind !== "text" || steps.length !== signs.length + 1) continue;
    const moved = steps.flatMap(({ paragraphs }) => paragraphs);
    const line = steps.flatMap(({ paragraphs }, i) => [...paragraphs, ...(signs[i] ? [{ ...arrows, inlines: [{ ...run, text: signs[i]! }], startsPage: false, blanks: 0 }] : [])]);
    own.splice(0, own.length, ...own.flatMap((para) => (para === arrows ? line : moved.includes(para) ? [] : [para])));
  }
}

/** Joins two frames that a line drawn from one to the other makes one line of, as a name and its amount. */
export function joinedByLines(all: Placed[], lines: Box[], isVertical: boolean): Placed[] {
  const out = [...all];
  const along = ({ x0, y0, x1, y1 }: Box): [number, number] => (isVertical ? [y0, y1] : [x0, x1]);
  const across = ({ x0, y0, x1, y1 }: Box): [number, number] => (isVertical ? [x0, x1] : [y0, y1]);
  for (const line of lines) {
    const [from, to] = along(line);
    const middle = (across(line)[0] + across(line)[1]) / 2;
    if (to - from < 2 * (across(line)[1] - across(line)[0])) continue;
    const own = out.filter((one) => isHead(one) && across(one.box)[0] < middle && across(one.box)[1] > middle);
    const near = (one: Placed): number => GUTTER * (one.paragraphs[0]!.size ?? 10);
    const [a, ...moreBefore] = own.filter((one) => Math.abs(from - along(one.box)[1]) <= near(one));
    const [b, ...moreAfter] = own.filter((one) => Math.abs(along(one.box)[0] - to) <= near(one));
    // A title in larger print is no amount, nor is a page number in a list of contents.
    if (!a || !b || a === b || [a, b].some((one) => /^\d*$/.test(lettersOf(textOf(one.paragraphs[0]!)))) || moreBefore.length || moreAfter.length || a.paragraphs[0]!.size !== b.paragraphs[0]!.size) continue;
    out.splice(out.indexOf(a), 1, { box: around(a.box, b.box), paragraphs: [joinedPara([...a.paragraphs, ...b.paragraphs])] });
    out.splice(out.indexOf(b), 1);
  }
  return out;
}
