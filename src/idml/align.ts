import type { ReportItem } from "../types.js";
import { fileOfPage, type BookFile } from "./files.js";
import type { Layout } from "./layout.js";
import { append, longestChain, pagesOf } from "./lists.js";
import { VOTE_CHARS, lettersOf, matchPages, printedOnce, type PageMatch, type PrintedPage } from "./print.js";
import { textOf } from "./stories.js";
import type { LayoutPage, StoryPara, TextFrame } from "./types.js";

/** A story whose thread is this long carries the running text; others are put in by their places. */
export const FLOW_FRAMES = 3;

/** Only where the files are of two versions do so many stories, and this share of them, not have the number of pages between the files that most have. */
const AGAINST = 3;
const AGAINST_SHARE = 0.15;
/** Fewer paragraphs than this do not tell the order of a book, which is print's for more than this share of them. */
const ORDERED = 20;
const SAME_ORDER = 0.95;
const LOOKED_FOR = 1000;
/** The share of these that must be in the same order in both. */
const IN_ORDER = 0.8;
/** A page with no more letters than this has no text but its head and folio. */
const HEAD_LETTERS = 40;
/** The most pages that one place may lack, past which the words were rather printed again elsewhere. */
const LACK = 16;

/** A story with the page its first words are on, in the layout and in print, null where print has them on none or on several. */
interface Anchor {
  text: string;
  page: number;
  at: number | null;
  isFlow: boolean;
}

/** What tells the two files to be of two versions. */
export interface Versions {
  /** The pages of the layout before which some were put in, as it numbers them now, and how many. */
  gaps: { before: number; count: number }[];
  /** The pages of the layout that print lacks between others, for each of which `print` has a hole. */
  absent: number[];
  /** Whether the pages of the two files part somewhere within the book. */
  isParted: boolean;
  /** Whether the PDF of one of several files lacks pages, so that those after it are out of place. */
  isShort?: boolean;
  /** How many pages the InDesign file has of its own. */
  own: number;
}

const isMany = (count: number, { cast }: PageMatch): boolean => count >= AGAINST && count >= cast * AGAINST_SHARE;

/** A story by its page and how far behind its own in print that is. */
interface Step {
  page: number;
  offset: number;
  isFlow: boolean;
}

/** The longest run of stories, by their pages, each at least as far behind print as the one before. */
const steady = (all: Step[]): Step[] => longestChain(all, (before, after) => after.offset >= before.offset && after.offset - before.offset <= LACK);

/** The page from which the offset of the later of two stories holds, by what is too short to tell a page of its own, such as the title of a part between them. */
function partingOf(before: { page: number; offset: number }, after: { page: number; offset: number }, print: PrintedPage[], anchors: Anchor[], layout: Layout): number {
  const said = anchors.flatMap(({ text, page }) => {
    if (page <= before.page || page >= after.page) return [];
    const letters = lettersOf(text).slice(0, VOTE_CHARS);
    if (!letters) return [];
    const [early, late] = [before, after].map(({ offset }) => print[page + offset]?.letters.includes(letters) ?? false);
    return early === late ? [] : [{ page, isLate: late }];
  });
  // A page of pictures alone has no more than a head and a folio in print either.
  const worded = new Set(layout.frames.map(({ page }) => page));
  const wordless = Array.from({ length: Math.max(0, after.page - before.page - 1) }, (_, i) => before.page + 1 + i).filter((page) => !worded.has(page)).flatMap((page) => {
    const [early, late] = [before, after].map(({ offset }) => (print[page + offset]?.letters.length ?? Infinity) <= HEAD_LETTERS);
    return early === late ? [] : [{ page, isLate: late }];
  });
  const between = [...said, ...wordless];
  let best = { page: after.page, borneOut: between.filter(({ isLate }) => !isLate).length };
  for (let page = after.page - 1; page > before.page; page -= 1) {
    const borneOut = between.filter((one) => one.isLate === one.page >= page).length;
    if (borneOut > best.borneOut) best = { page, borneOut };
  }
  return best.page;
}

/** Of the stories that do not have the number of pages between the files that most have, whether those of `chain` are nearly all. */
function isSteady(chain: Step[], all: Step[], { offset: usual }: PageMatch): boolean {
  const others = (own: Step[]): number => own.filter(({ offset }) => offset !== usual).length;
  return others(chain) >= others(all) * IN_ORDER;
}

/** A short text alone may have its words printed elsewhere as well; that a chapter begins with them is telling. */
const telling = (all: Step[]): Step[] => all.filter((one, at) => one.isFlow || all.some((other, i) => i !== at && other.offset === one.offset));

/** Where print goes on with more pages than the layout has: before which of its pages, and how many. Empty for files of one version, or that nothing brings together. */
function gapsIn(print: PrintedPage[], layout: Layout, anchors: Anchor[], all: Step[], match: PageMatch): { page: number; count: number }[] {
  if (!isMany(match.cast - match.votes, match)) return [];
  const chain = steady(telling(all));
  // Words printed elsewhere come in no order.
  if (!isSteady(chain, all, match)) return [];
  return chain.slice(1).flatMap((one, i) => (one.offset > chain[i]!.offset ? [{ page: partingOf(chain[i]!, one, print, anchors, layout), count: one.offset - chain[i]!.offset }] : []));
}

/** Where print goes on without pages that the layout has: before which of its pages, and how many. Empty for files of one version, or that nothing brings together. */
function absentIn(print: PrintedPage[], layout: Layout, anchors: Anchor[], all: Step[], match: PageMatch): { page: number; count: number; offset: number }[] {
  if (!isMany(match.cast - match.votes, match)) return [];
  const told = mirrored(telling(all));
  const chain = steady(told);
  if (!isSteady(chain, mirrored(all), { ...match, offset: -match.offset })) return [];
  return mirrored(chain).slice(1).flatMap((one, i) => {
    const before = { page: chain[i]!.page, offset: -chain[i]!.offset };
    const count = before.offset - one.offset;
    // Those it lacks come after the page that the one before begins on.
    return count > 0 ? [{ page: Math.max(before.page + count + 1, partingOf(before, one, print, anchors, layout)), count, offset: one.offset }] : [];
  });
}

/** As print has ever fewer pages where it lacks some, each step is as far ahead of it as it was behind. */
const mirrored = (all: Step[]): Step[] => all.map((one) => ({ ...one, offset: -one.offset })).sort((a, b) => a.page - b.page || a.offset - b.offset);

/** The layout with empty pages where print goes on, in which the running texts that end before them go on as well. */
function withPages(layout: Layout, lacks: { page: number; count: number }[]): { layout: Layout; gaps: Versions["gaps"] } {
  const pages: Layout["pages"] = [];
  const now: number[] = [];
  const gaps: Versions["gaps"] = [];
  // The pages put in within the part of the book that is numbered on as one.
  let numberedOn = 0;
  layout.pages.forEach((page, at) => {
    const count = lacks.reduce((sum, one) => (one.page === at ? sum + one.count : sum), 0);
    const last = layout.pages[at - 1] ?? page;
    for (let i = 1; i <= count; i += 1) pages.push({ ...last, isAdded: true, printedName: numbered(last, numberedOn + i) });
    const isGoingOn = at === 0 || (/^\d+$/.test(last.name) === /^\d+$/.test(page.name) && Number(page.name) > Number(last.name));
    // Each file is numbered by itself, whatever the one before it lacks.
    numberedOn = (page.file ?? 0) !== (last.file ?? 0) ? 0 : isGoingOn ? numberedOn + count : 0;
    if (count) gaps.push({ before: pages.length, count });
    now.push(pages.length);
    pages.push(numberedOn ? { ...page, printedName: numbered(page, numberedOn) } : page);
  });
  const to = (page: number): number => now[page]!;
  const moved = layout.frames.map((one) => ({ ...one, page: to(one.page) }));
  const threads = new Map<string, TextFrame[]>();
  for (const frame of moved) append(threads, frame.story, frame);
  const frames = [...threads.values()].flatMap((own) => {
    if (own.length < FLOW_FRAMES) return own;
    const last = own.at(-1)!.page;
    const next = Math.min(...moved.flatMap(({ page }) => (page > last ? [page] : [])));
    return gaps.reduce((all, { before, count }) => {
      const at = all.findIndex(({ page }) => page >= before);
      // Within the text, on the pages put in; after its end, on the empty ones before those as well.
      const from = at > 0 ? before - count : last + 1;
      if (at === 0 || (at < 0 && (before <= last || before > next))) return all;
      const head = at < 0 ? all : all.slice(0, at);
      // Pages take turns in how they are set.
      return [...head, ...Array.from({ length: before - from }, (_, i) => ({ ...(head.at(-2 + (i % 2)) ?? head[0]!), page: from + i })), ...(at < 0 ? [] : all.slice(at))];
    }, own);
  });
  return {
    gaps,
    layout: {
      ...layout, pages, frames,
      graphics: layout.graphics.map((one) => ({ ...one, page: to(one.page), pages: one.pages.map(to), ...(one.bled && { bled: one.bled.map(to) }) })),
      shapes: layout.shapes.map((one) => ({ ...one, page: to(one.page) })),
    },
  };
}

/** Print with each page moved to another place, and holes between, which no method of a list visits but `find` and the like. */
function withHoles(print: PrintedPage[], moved: (at: number) => number): PrintedPage[] {
  const out: PrintedPage[] = [];
  print.forEach((page, at) => {
    out[moved(at)] = page;
  });
  return out;
}

/** The number a page has in print that is `added` pages further on, if it has one. */
const numbered = ({ name }: LayoutPage, added: number): string | undefined => (/^\d+$/.test(name) ? String(Number(name) + added) : undefined);

/** Where the PDF of a file has pages that the file has not, which would put every file after it out of place: before which page, and how many. `isShort` where a PDF lacks pages instead, which nothing here can put right. */
function betweenFiles(layout: Layout, print: PrintedPage[], stories: Map<string, StoryPara[]>, files: BookFile[]): { lacks: { page: number; count: number }[]; isShort: boolean } {
  if (files.length < 2) return { lacks: [], isShort: false };
  const fileOf = fileOfPage(files);
  const anchors = anchorsOf(layout, print, stories);
  const offsets = files.map((_, at) => {
    const own = layout.pages.flatMap(({ file }, page) => (file === at + 1 ? [page] : []));
    const printed = print.flatMap(({ number }, page) => (fileOf(number) === at ? [page] : []));
    if (!own.length || !printed.length) return null;
    const usual = printed[0]! - own[0]!;
    if (own.length === printed.length) return usual;
    // The pages it has more of may be before its own.
    const { offset, votes } = matchPages(anchors.filter(({ page, at: found }) => layout.pages[page]!.file === at + 1 && found !== null && fileOf(print[found]!.number) === at));
    return votes ? offset : usual;
  });
  let now = offsets[0] ?? 0;
  let isShort = false;
  const lacks = offsets.flatMap((offset, at) => {
    const count = offset === null ? 0 : offset - now;
    isShort ||= count < 0;
    if (!at || count <= 0) return [];
    now += count;
    return [{ page: layout.pages.findIndex(({ file }) => file === at + 1), count }];
  });
  return { lacks, isShort };
}

/**
 * Finds how many pages the two files are apart. Where print has more pages than the InDesign file, as when a chapter was set shorter
 * after the PDF was made, puts empty ones into the layout, so that every page is as far from its own in print as the rest.
 * Where print has fewer, the pages it lacks are holes in what is returned of it: nothing is there, as past its end.
 */
export function matchVersions(own: Layout, print: PrintedPage[], stories: Map<string, StoryPara[]>, files: BookFile[] = []): { layout: Layout; print: PrintedPage[]; match: PageMatch; versions: Versions } {
  const { lacks, isShort } = betweenFiles(own, print, stories, files);
  const apart = lacks.length ? withPages(own, lacks) : { layout: own, gaps: [] };
  const found = matchWithin(apart.layout, print, stories);
  const { gaps } = found.versions;
  // Those put in between the files are counted among the pages as they are now.
  const moved = apart.gaps.map(({ before, count }) => ({ before: before + gaps.reduce((sum, one) => (one.before - one.count - sum <= before ? sum + one.count : sum), 0), count }));
  const all = [...gaps, ...moved].sort((a, b) => a.before - b.before);
  return { ...found, versions: { ...found.versions, isParted: found.versions.isParted || isShort, isShort, gaps: all, own: own.pages.length } };
}

function anchorsOf(layout: Layout, print: PrintedPage[], stories: Map<string, StoryPara[]>): Anchor[] {
  const threads = new Map<string, TextFrame[]>();
  for (const frame of layout.frames) append(threads, frame.story, frame);
  return [...stories].flatMap(([id, paragraphs]): Anchor[] => {
    const text = paragraphs.map(textOf).join("");
    const own = threads.get(id);
    return paragraphs.length && own ? [{ text, page: own[0]!.page, at: printedOnce(print, text), isFlow: own.length >= FLOW_FRAMES }] : [];
  });
}

function matchWithin(layout: Layout, print: PrintedPage[], stories: Map<string, StoryPara[]>): { layout: Layout; print: PrintedPage[]; match: PageMatch; versions: Versions } {
  const anchors = anchorsOf(layout, print, stories);
  const match = matchPages(anchors);
  const all = anchors.flatMap(({ page, at, isFlow }) => (at === null ? [] : [{ page, offset: at - page, isFlow }])).sort((a, b) => a.page - b.page || a.offset - b.offset);
  const isDrifting = isMany(match.cast - match.votes, match) && (isSteady(steady(all), all, match) || isSteady(steady(mirrored(all)), mirrored(all), { ...match, offset: -match.offset }));
  const versions = { gaps: [], absent: [], isParted: isMany(match.against, match) || isDrifting, own: layout.pages.length };
  // Those the PDF says itself that it lacks.
  const declared = layout.pages.flatMap((_, page) => (page + match.offset >= 0 && page + match.offset < print.length && !print[page + match.offset] ? [page] : []));
  const lacks = gapsIn(print, layout, anchors, all, match);
  if (!lacks.length) {
    const absent = absentIn(print, layout, anchors, all, match);
    if (!absent.length) return { layout, print, match, versions: { ...versions, absent: versions.isParted ? [] : declared } };
    const moved = (at: number): number => at + absent.reduce((sum, { page, count, offset }) => (page + offset <= at ? sum + count : sum), 0);
    return {
      layout, print: withHoles(print, moved), match: matchPages(anchors.map((one) => ({ ...one, at: one.at === null ? null : moved(one.at) }))),
      versions: { ...versions, absent: absent.flatMap(({ page, count }) => Array.from({ length: count }, (_, i) => page - count + i)) },
    };
  }
  const fitted = withPages(layout, lacks);
  const shifted = (page: number): number => page + lacks.reduce((sum, one) => (one.page <= page ? sum + one.count : sum), 0);
  return { layout: fitted.layout, print, match: matchPages(anchors.map((one) => ({ ...one, page: shifted(one.page) }))), versions: { ...versions, gaps: fitted.gaps } };
}

/** The share of the paragraphs that print has once that it has in the order of the book, null when there are too few to tell. */
function orderIn(paragraphs: string[], print: PrintedPage[]): number | null {
  // Each is looked for in the whole of print, so of a long book some will do.
  const every = Math.ceil(paragraphs.length / LOOKED_FOR);
  const pages = paragraphs.flatMap((text, i) => (i % every ? [] : (printedOnce(print, text) ?? [])));
  if (pages.length < ORDERED) return null;
  // The last page of the best run of each length.
  const ends: number[] = [];
  for (const page of pages) {
    const at = ends.findIndex((end) => end > page);
    ends[at < 0 ? ends.length : at] = page;
  }
  return ends.length / pages.length;
}

/** Tells that the two files seem to be of two versions; `missing` pages of running text are not in the PDF, `kept` are the names of all whose text is in the book though they are not, and `lacked` those of the pages in `absent`. */
export function versionItems({ gaps, absent, isParted, isShort, own }: Versions, { missing, kept, lacked }: { missing: number; kept: string[]; lacked: string[] }, paragraphs: string[], print: PrintedPage[], numberOf: (page: number) => number | null): ReportItem[] {
  const order = orderIn(paragraphs, print);
  const isOther = order !== null && order < SAME_ORDER;
  if (!gaps.length && !absent.length && !isParted && !missing && !kept.length && !isOther) return [];
  const done = (gaps.length || absent.length) && !isShort ? "已按各章的文字重新對位" : "未能重新對位，圖片和獨立文字的位置可能不準";
  // Those the PDF lacks are holes, and a spread is two pages of the book.
  const numbers = print.flatMap(({ number }) => number);
  const files = new Set(numbers).size;
  const spreads = files < numbers.length ? `（PDF 檔有 ${files} 頁，跨頁當作兩頁計算）` : "";
  return [{
    level: "yellow", code: "versions-differ",
    message: `INDD 有 ${own} 頁，PDF 有 ${numbers.length} 頁${spreads}，兩份檔案可能不是同一版。如果 INDD 是為電子書修改過的版本，可以照用，請核對以下位置；如果不是，請換上同一版的檔案。${done}；EPUB 的文字以 INDD 為準，圖片由 PDF 擷取`,
    detail: [
      ...gaps.map(({ before, count }) => `PDF 第 ${numberOf(before) ?? "?"} 頁之前：INDD 少 ${count} 頁`),
      ...(lacked.length ? [`PDF 少了 INDD 第 ${lacked.join("、")} 頁`] : []),
      ...(missing ? [`INDD 有 ${missing} 頁正文在 PDF 沒有對應的頁，EPUB 已保留這些文字`] : []),
      ...(kept.length ? [`INDD 第 ${kept.join("、")} 頁在 PDF 沒有，EPUB 已保留這些頁的文字；如是書衣，請自行刪去`] : []),
      ...(isOther ? [`約 ${Math.max(1, Math.round((1 - order) * 100))}% 的段落在 PDF 的次序不同，EPUB 按 INDD 排列`] : []),
      ...((!gaps.length && !absent.length && isParted) || isShort ? ["各章在兩份檔案相差的頁數不一"] : []),
    ].join("\n"),
    pages: pagesOf(gaps.flatMap(({ before }) => numberOf(before) ?? [])),
  }];
}
