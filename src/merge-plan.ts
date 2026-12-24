import type { Element } from "@xmldom/xmldom";
import { parseMarker } from "./build/markers.js";
import { paragraphText } from "./build/runs.js";
import { bodyParagraphs, docxBody, prepareBody } from "./docx/body.js";
import { frameOf } from "./docx/frames.js";
import { isTabName } from "./docx/tab-names.js";
import { openDocx } from "./docx/package.js";
import { StyleResolver, styleHeadingKind } from "./docx/styles.js";
import { isContentsTitle, LEADERS, NOTE_NUMBERS, plainMarks } from "./docx/contents.js";
import { W, ancestor, contentElements, isW, paraStyleId } from "./docx/xml.js";
import type { MergeFile, MergePart, MergePlan } from "./types.js";

const TITLE_MAX_CHARS = 40;
const FRONT = /^(?:(?:[代自總总譯译原]|推薦|推荐|作者|編者|编者|新版|再版|初版)?序|前言|導[言讀論]|导[言读论]|引[言子]|緒論|绪论|楔子)/;
const BACK = /^(?:後記|后记|跋|結[語論]|结[语论]|尾聲|尾声|附錄|附录|參考|参考|鳴謝|鸣谢|致謝|致谢)/;
const OUTLINE_NAME = /^(?:全書|全书)?(?:大綱|大纲|綱要|纲要)$/;
/** A sentence, or one with its note's number, which after ！ or ？ may be a title's page instead. */
const SENTENCE = new RegExp(`(?:[。！？!?][^\\p{L}\\p{N}]*|(?:。|\\p{Script=Latin}\\.)["'」』”’）)】》\\]]*\\s?(?:[[(]?${NOTE_NUMBERS}[\\])]?)?)$`, "u");
/** An ellipsis, which ends a sentence too unless it is long enough to lead to a page number. */
const TRAILING_OFF = /(?:[…⋯]|\.{3})["'」』”’）)】》\]]*$/u;
/** An outline has at least this many lines, more than half of them other files' titles. */
const OUTLINE_MIN_LINES = 3;
const OUTLINE_LINE_MAX = 60;
/** A title shorter than this turns up in any text. */
const OUTLINE_TITLE_MIN = 3;

const PICTURES = ["drawing", "pict", "object"];

const holdsPicture = (p: Element): boolean =>
  [...contentElements(p)].some((element) => PICTURES.some((name) => isW(element, name)));

const holdsNote = (p: Element): boolean =>
  [...contentElements(p)].some((element) => isW(element, "footnoteReference") || isW(element, "endnoteReference"));

export interface PartTitle {
  title: string;
  from: MergePart["titleFrom"];
  /** The paragraph that is the title, null when the file name is. */
  paragraph: Element | null;
  /** Google Docs' tab names above it, which are no part of the text. */
  tabNames: Element[];
  /** Paragraphs above the title that hold only note references, which would join the chapter before. */
  notes: Element[];
  /** The other paragraphs above it without text or picture, which would part it from a picture there. */
  textless: Element[];
  /** The first paragraph the file's chapter has, its title or a picture above that; null when the title is the file name. */
  first: Element | null;
  /** The visible text of each paragraph below the tab names, blank ones left out. */
  lines: string[];
  /** The text of the tab names, whether they go or stay. */
  tabTexts: string[];
}

const baseName = (name: string): string => name.replace(/^.*[/\\]/, "").replace(/\.docx?$/i, "").trim();

/** The number a file name opens with, by its parts: 1.10 is [1, 10]. */
const NUMBER = /^\s*第?\s*(\d+(?:\.\d+)*)(?!\d)\s*[章回節节篇]?/;

/** The name less its number and extension, or the whole name where nothing else is left. */
function nameTitle(name: string): string {
  const base = baseName(name);
  return base.replace(NUMBER, "").replace(/^[\s._\-–—、:：]+/, "").trim() || base;
}

/**
 * The chapter title of one file: its first paragraph when that is a heading or short enough to be one,
 * else the file name, so that no text ever joins the chapter of the file before.
 * It is read from a copy prepared as the builder prepares the body, so both see the same text; `body` stays as it is.
 */
export function partTitle(body: Element, styles: StyleResolver, { name, keepTabNames }: Pick<MergeFile, "name" | "keepTabNames">): PartTitle {
  const copy = body.cloneNode(true) as Element;
  const originals = Array.from(body.getElementsByTagNameNS(W, "p"));
  const original = new Map(Array.from(copy.getElementsByTagNameNS(W, "p"), (p, i) => [p, originals[i]!]));
  prepareBody(copy, styles);
  const paragraphs = bodyParagraphs(copy).map((p) => ({ p, text: paragraphText(p).replace(/\s+/g, " ").trim() }));
  const shown = paragraphs.filter(({ text }) => text);
  const start = shown.findIndex(({ p }) => !isTabName(p, styles));
  const tabs = start < 0 ? shown : shown.slice(0, start);
  const tabTexts = tabs.map(({ text }) => text);
  const own = keepTabNames ? shown : shown.slice(tabs.length);
  const tabNames = keepTabNames ? [] : tabs.map(({ p }) => original.get(p)!);
  const lines = own.map(({ text }) => text);
  const first = own[0];
  // A marker is an instruction to the builder, which opens no chapter.
  if (first && !ancestor(first.p, "tbl") && !parseMarker(first.text).marker) {
    const kind = styleHeadingKind(styles, paraStyleId(first.p));
    const above = paragraphs.slice(0, paragraphs.indexOf(first)).filter(({ text }) => !text).map(({ p }) => p);
    const opening = above.find(holdsPicture) ?? first.p;
    const others = above.filter((p) => !holdsPicture(p));
    const found = {
      title: first.text,
      paragraph: original.get(first.p)!,
      tabNames,
      notes: others.filter(holdsNote).map((p) => original.get(p)!),
      textless: others.filter((p) => !holdsNote(p)).map((p) => original.get(p)!),
      first: original.get(opening)!,
      lines,
      tabTexts,
    };
    if (kind === 1 || kind === "title") return { ...found, from: "heading" };
    // Words in a box are a quotation or a note sooner than a title.
    if (!frameOf(first.p) && [...first.text].length <= TITLE_MAX_CHARS && !/[。，；]$/.test(first.text)) return { ...found, from: "text" };
  }
  return { title: nameTitle(name), from: "name", paragraph: null, tabNames, notes: [], textless: [], first: null, lines, tabTexts };
}

const compareNumbers = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? -1) - (b[i] ?? -1);
    if (difference) return difference;
  }
  return 0;
};

/** The numbers skipped between two that follow each other: 7 and 9 skip 8, 1.7 and 2.1 none. */
function skipped(a: number[], b: number[]): string[] {
  const at = a.findIndex((n, i) => n !== b[i]);
  if (at < 0 || b[at] === undefined) return [];
  const count = b[at]! - a[at]! - 1;
  // A name that opens with a year or a date is no sequence.
  if (count > 20) return [];
  return Array.from({ length: Math.max(0, count) }, (_, i) => [...a.slice(0, at), a[at]! + 1 + i].join("."));
}

interface Entry extends Pick<PartTitle, "title" | "from" | "lines" | "tabTexts"> {
  index: number;
  name: string;
  number: number[] | null;
  /** Front matter 0, numbered files 1, files no rule places 2, back matter 3. */
  place: number;
}

const lettersOf = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, "");

/** A file so named may hold the book's text after its list of contents. */
const isContents = ({ title, name }: Pick<Entry, "title" | "name">): boolean => [title, nameTitle(name)].some(isContentsTitle);
const holdsText = ({ lines }: Pick<Entry, "lines">): boolean => lines.some((line) => !LEADERS.test(line) && (SENTENCE.test(plainMarks(line)) || TRAILING_OFF.test(line)));

/** Whether most lines name another file's title, with its number or author, as in the outline of the book. */
function isOutline(lines: string[], others: string[]): boolean {
  const titles = others.filter((title) => [...title].length >= OUTLINE_TITLE_MIN);
  const naming = lines.filter((line) => {
    const letters = lettersOf(line);
    return [...line].length <= OUTLINE_LINE_MAX && titles.some((title) => letters.includes(title));
  });
  return lines.length >= OUTLINE_MIN_LINES && naming.length * 2 > lines.length;
}

/**
 * How to join the files of a book that came as one file a chapter: their order, by the numbers of the file names,
 * and each one's chapter title. Word's own temporary files are left out.
 */
export async function planMerge(files: MergeFile[]): Promise<MergePlan> {
  const entries: Entry[] = [];
  for (const [index, file] of files.entries()) {
    const { name, data } = file;
    if (/^[~.]/.test(name.replace(/^.*[/\\]/, ""))) continue;
    const pkg = await openDocx(data, { media: false }).catch((error: Error) => {
      throw new Error(`${name}: ${error.message}`, { cause: error });
    });
    const { title, from, lines, tabTexts } = partTitle(docxBody(pkg), new StyleResolver(pkg.styles), file);
    const digits = NUMBER.exec(baseName(name))?.[1];
    const number = digits === undefined ? null : digits.split(".").map(Number);
    const words = [nameTitle(name), title];
    const place = number ? 1 : words.some((word) => FRONT.test(word) || isContentsTitle(word)) ? 0 : words.some((word) => BACK.test(word)) ? 3 : 2;
    entries.push({ index, name, title, from, lines, tabTexts, number, place });
  }
  entries.sort(
    (a, b) =>
      a.place - b.place ||
      (a.number && b.number ? compareNumbers(a.number, b.number) : 0) ||
      a.name.localeCompare(b.name, "zh-Hant", { numeric: true }),
  );

  const missing: string[] = [];
  const duplicates = new Set<string>();
  const numbered = entries.flatMap(({ number }) => (number ? [number] : []));
  numbered.slice(1).forEach((number, i) => {
    const before = numbered[i]!;
    if (compareNumbers(before, number) === 0) duplicates.add(number.join("."));
    else missing.push(...skipped(before, number));
  });

  const parts = entries.map((entry): MergePart => {
    const others = entries.filter((other) => other !== entry).map((other) => lettersOf(other.title));
    return {
      index: entry.index,
      name: entry.name,
      title: entry.title,
      titleFrom: entry.from,
      tabNames: entry.tabTexts,
      isOutline: [entry.title, nameTitle(entry.name)].some((name) => OUTLINE_NAME.test(name)) || (isContents(entry) ? !holdsText(entry) : isOutline(entry.lines, others)),
      isUnplaced: entry.place === 2,
    };
  });
  return { parts, missing, duplicates: [...duplicates] };
}
