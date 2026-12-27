import { inLanguage } from "../text/language.js";
import type { ReportItem } from "../types.js";
import { isMatter } from "./headings.js";
import type { Layout } from "./layout.js";
import { PLAIN, typed } from "./marks.js";
import { gramsOf, lettersOf, uncovered } from "./print.js";
import { textOf } from "./stories.js";
import { isBetweenWords } from "./typeset.js";
import type { Box, Inline, LeftOut, StoryPara } from "./types.js";

/** What a text of a jacket is, which someone says of it, in the order that these go in at the end of a book; how to read it goes before the first chapter. */
export const JACKET_KINDS = ["endorsement", "author", "translator", "other", "reading"] as const;
export type JacketKind = (typeof JACKET_KINDS)[number];

/** A text of the jacket that the pages of the book do not have, which goes in only when someone asks for it. */
export interface JacketText {
  /** The story it begins with. */
  id: string;
  /** The page it is on as InDesign names it. */
  page: string;
  paragraphs: StoryPara[];
  text: string;
}

export interface JacketStory {
  id: string;
  page: number;
  box: Box;
  paragraphs: StoryPara[];
}

/** One of fewer letters is a title, a name or the like. */
const LEAST = 20;
/** With so much of it in the pages too, it is there already. */
const SAME = 0.8;
/** Texts set alike and this near under one another, in lines, go on. */
const NEAR = 1.2;
const ALIGNED = 4;
/** What a shop needs, which is no text to read; a sentence may well speak of a price. */
const NO_TEXT = /ISBN|定\s*價|售\s*價|Price\s*[:：]|(?:建議|圖書)?分類\s*[:：]/i;
/** An address on a line of its own, known by how it begins, by a path after it or by its ending, which goes with the text above that sends its readers there. */
const ADDRESS = /^\s*(?:(?:https?:\/\/|www\.)[\w-]+(?:\.[\w-]+)+|[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?=\/\S)|[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|gov|edu|info|io|me|co|hk|tw|cn|mo|jp|uk|sg|my))(?::\d+)?(?:[/?#]\S*)?\s*$/i;
const SENDS = /網址|网址|網站|网站|QR|二維碼|二维码|掃描|扫描/i;
/** It is no further under it than this, in points, as the code to scan stands between. */
const FAR = 100;
/** Who made the jacket, on a line of its own. */
const CREDIT = /^\s*(?:(?:封面|書籍|裝幀|美術|版面)*設計|(?:cover |book )?des[gi]{2}n(?:ed)?(?: by)?\b)/i;
const CREDIT_MAX = 40;
/** Whose the rights are, which the imprint tells. */
const RIGHTS = /all rights reserved|©|copyright|版權所有|版权所有|翻印必究/i;
const RIGHTS_MAX = 80;
/** What a jacket calls such a text, on a line above it. */
const TITLED = /^[\s【〔［[]*(?:(?:使用|閱讀|註釋|註解|編輯|版本)?說明|凡例|(?:各界|名家|專業|好評|聯合)*推薦(?:語|人|序)?|(?:作者|譯者|著者|繪者|編者)(?:簡介|介紹)|關於(?:作者|譯者|本書))[\s】〕］\]：:]*$/;

/** A line that names someone, with nothing after it. */
const HEAD_CHARS = 25;
const CODE = /二維碼|二维码|QR\s*code|掃描|扫描/i;
const HAS_ADDRESS = /https?:\/\/|www\.|[a-z\d-]+\.[a-z]{2,}(?:\/|\b)/i;

const isForShop = (para: StoryPara): boolean => { const text = textOf(para); return NO_TEXT.test(text) && !/[。！？]/.test(text); };
const saidIn = (paragraphs: StoryPara[]): StoryPara[] => paragraphs.filter((para) => lettersOf(textOf(para)));
const wordsOf = (paragraphs: StoryPara[]): string => paragraphs.map((para) => textOf(para).trim()).join("\n");

/** The texts of a jacket worth asking about, `print` being the letters of the pages of the book. */
export function jacketTexts(stories: JacketStory[], { pages }: Pick<Layout, "pages">, print: string[]): JacketText[] {
  if (!stories.length) return [];
  const grams = gramsOf(print.join(""));
  const own = stories
    .map((one) => ({ ...one, paragraphs: saidIn(one.paragraphs).filter((para) => !isForShop(para)) }))
    .filter(({ paragraphs }) => {
      const text = wordsOf(paragraphs);
      if (!paragraphs.length || ADDRESS.test(text) || (text.length <= CREDIT_MAX && CREDIT.test(text)) || (text.length <= RIGHTS_MAX && RIGHTS.test(text))) return false;
      const letters = lettersOf(text);
      const missing = uncovered(letters, grams).reduce((sum, gap) => sum + gap.length, 0);
      return missing > (1 - SAME) * letters.length;
    })
    .sort((a, b) => a.page - b.page || a.box.x0 - b.box.x0);
  // Frames of one column may begin a little apart.
  const columns: JacketStory[][] = [];
  for (const one of own) {
    const first = columns.at(-1)?.[0];
    if (first && first.page === one.page && one.box.x0 - first.box.x0 < ALIGNED) columns.at(-1)!.push(one);
    else columns.push([one]);
  }
  const joined: JacketStory[] = [];
  for (const one of columns.flatMap((column) => column.sort((a, b) => a.box.y0 - b.box.y0))) {
    const last = joined.at(-1);
    const size = one.paragraphs[0]!.size ?? 0;
    const isOn = last && last.page === one.page && last.paragraphs.at(-1)!.size === size && Math.abs(last.box.x0 - one.box.x0) < ALIGNED && Math.abs(one.box.y0 - last.box.y1) < NEAR * size;
    if (isOn) joined[joined.length - 1] = { ...last, box: { ...last.box, y1: one.box.y1 }, paragraphs: [...last.paragraphs, ...one.paragraphs] };
    else joined.push(one);
  }
  for (const { page, box, paragraphs } of stories) {
    if (!ADDRESS.test(wordsOf(saidIn(paragraphs)))) continue;
    const above = joined.filter((one) => one.page === page && Math.abs(one.box.x0 - box.x0) < ALIGNED && box.y0 >= one.box.y1 && box.y0 - one.box.y1 < FAR).at(-1);
    if (above && SENDS.test(wordsOf(above.paragraphs))) above.paragraphs = [...above.paragraphs, ...saidIn(paragraphs)];
  }
  // A file may have the jacket and its flaps apart, or two versions of them.
  const seen: string[] = [];
  return joined.flatMap(({ id, page, paragraphs }) => {
    const text = wordsOf(paragraphs);
    const letters = lettersOf(text);
    if (letters.length <= LEAST || seen.some((other) => other.includes(letters))) return [];
    seen.push(letters);
    return [{ id, page: pages[page]!.label, paragraphs, text }];
  });
}

/** What a chapter of such texts is called where the jacket does not say. */
const kindTitle = (kind: JacketKind, language = "zh"): string => inLanguage(language, {
  endorsement: { hant: "推薦語", hans: "推荐语", ja: "推薦の言葉", other: "Praise for the Book" },
  author: { hant: "作者簡介", hans: "作者简介", ja: "著者紹介", other: "About the Author" },
  translator: { hant: "譯者簡介", hans: "译者简介", ja: "訳者紹介", other: "About the Translator" },
  reading: { hant: "閱讀說明", hans: "阅读说明", ja: "凡例", other: "A Note on the Text" },
  other: { hant: "書衣文字", hans: "书衣文字", ja: "カバーの文", other: "From the Jacket" },
}[kind]);

/** Whether a chapter comes before the first of the text, by its title, which its writer may stand after. */
export function isPreface(title: string): boolean {
  const [name] = title.trim().split(/\s/);
  return [title, name!].some((text) => isMatter({ text })) || /^\p{Script=Han}{1,3}序$/u.test(name!);
}

export interface JacketChapter {
  kind: JacketKind;
  title: string;
  /** Whether it is in print, or is added; one that is added to nothing in particular is only in the contents. */
  isPrinted: boolean;
  /** The paragraphs of each text, or of each person a text tells of. */
  parts: StoryPara[][];
}

/** A name on a line of its own is no longer than this. */
const NAME_CHARS = 12;
const isName = (para: StoryPara): boolean => { const text = textOf(para).trim(); return text.length <= NAME_CHARS && !/[。，、；：,;:]/.test(text); };
/** Of the longest line of a paragraph, one this long is full. */
const FULL = 0.85;
/** A paragraph without the breaks print has only because a line is full, which one in the middle of its page keeps. */
function joinedLines(para: StoryPara): StoryPara {
  const lines = textOf(para).split("\n").map((line) => line.trim());
  const most = Math.max(...lines.map(({ length }) => length));
  if (para.align || lines.length < 2) return para;
  let at = -1;
  return { ...para, inlines: para.inlines.flatMap((one): Inline[] => {
    if (one.kind !== "break") return [one];
    at += 1;
    const [line, next] = [lines[at] ?? "", lines[at + 1] ?? ""];
    if (line.length < FULL * most || /[。！？.!?：:]$/.test(line)) return [one];
    return isBetweenWords(line, next) ? [{ kind: "text", text: " ", marks: PLAIN }] : [];
  }) };
}

/** The address a line is, with what a browser needs before it, null for any other. */
export const addressIn = (para: StoryPara): string | null => {
  const text = textOf(para).trim();
  return !ADDRESS.test(text) ? null : /^https?:/i.test(text) ? text : `https://${text}`;
};

/** The paragraphs of a text about several people, each from the name after what is said of another. */
function byPerson(paragraphs: StoryPara[]): StoryPara[][] {
  const parts: StoryPara[][] = [];
  paragraphs.forEach((para, i) => {
    if (!i || (isName(para) && !isName(paragraphs[i - 1]!) && /[。！？.!?]\s*$/.test(textOf(paragraphs[i - 1]!)))) parts.push([]);
    parts.at(-1)!.push(para);
  });
  return parts;
}

/** The chapters of the texts that were asked for, by what each was said to be. */
export function jacketChapters(texts: JacketText[], chosen: Readonly<Record<string, JacketKind>>, language?: string): JacketChapter[] {
  return JACKET_KINDS.flatMap((kind) => {
    const own = texts.filter(({ id }) => chosen[id] === kind).map(({ paragraphs }) => paragraphs);
    if (!own.length) return [];
    const said = textOf(own[0]![0]!).trim();
    const isPrinted = TITLED.test(said) && own.flat().length > 1;
    if (isPrinted) own[0] = own[0]!.slice(1);
    const parts = (kind === "author" || kind === "translator" ? own.flatMap(byPerson) : own).map((part) => part.map(joinedLines)).filter(({ length }) => length);
    return [{ kind, title: isPrinted ? said.replace(/^[\s【〔［[]+|[\s】〕］\]：:]+$/g, "") : kindTitle(kind, language), isPrinted, parts }];
  });
}

/** How many lines at the start of what is told of a person are the name, in print seldom set in as the text is. */
export function namesIn(part: StoryPara[]): number {
  const at = part.findIndex((para) => { const text = textOf(para).trim(); return text.length > HEAD_CHARS || /[\p{P}]$/u.test(text.replace(/[）)」』》]$/, "")); });
  return Math.max(0, at);
}

/** Tells which texts of the jacket went in, `chosen` being them, and which of their titles are not in print. */
export function jacketItems(chapters: JacketChapter[], chosen: JacketText[]): ReportItem[] {
  if (!chapters.length) return [];
  return [{
    level: "green", code: "jacket-added", message: `已按你的選擇放入書衣文字，共 ${chapters.length} 章`,
    detail: chapters.map(({ title, isPrinted, kind }) => `「${title}」${isPrinted ? "：標題照書衣" : kind === "other" ? "：頁上沒有標題，名稱只在目錄" : "：標題是加上的"}`).join("\n"),
  }, ...(chosen.some(({ paragraphs }) => { const text = wordsOf(paragraphs); return CODE.test(text) && !HAS_ADDRESS.test(text); }) ? [{
    level: "yellow" as const, code: "jacket-code-lost", message: "書衣文字提到二維碼，但沒有收入二維碼或網址，讀者無從查閱，請補上網址或圖片。",
  }] : [])];
}

/** What is left out of the book once these texts of the jacket are in; a second copy of one still is. */
export function withoutJacket(leftOut: LeftOut[], chosen: JacketText[]): LeftOut[] {
  const rest = [...leftOut];
  for (const { page, paragraphs } of chosen) for (const para of paragraphs) {
    const text = textOf({ inlines: typed(para.inlines) }).trim();
    const at = rest.findIndex((one) => one.reason === "not-in-pdf" && one.page === page && one.text === text);
    if (at >= 0) rest.splice(at, 1);
  }
  return rest;
}
