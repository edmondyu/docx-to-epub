import { inLanguage } from "../text/language.js";
import type { ReportItem } from "../types.js";
import { isMatter } from "./headings.js";
import type { Layout } from "./layout.js";
import { typed } from "./marks.js";
import { gramsOf, lettersOf, uncovered } from "./print.js";
import { textOf } from "./stories.js";
import type { Box, LeftOut, StoryPara } from "./types.js";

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
const NO_TEXT = /ISBN|定\s*價|售\s*價|Price\s*[:：]|(?:建議|圖書)?分類\s*[:：]|^\s*(?:https?:\/\/|www\.)?[\w-]+(?:\.[\w-]+)+(?:\/\S*)?\s*$/i;
/** Who made the jacket, on a line of its own. */
const CREDIT = /^\s*(?:(?:封面|書籍|裝幀|美術|版面)*設計|(?:cover |book )?des[gi]{2}n(?:ed)?(?: by)?\b)/i;
const CREDIT_MAX = 40;
/** What a jacket calls such a text, on a line above it. */
const TITLED = /^[\s【〔［[]*(?:(?:使用|閱讀|註釋|註解|編輯|版本)?說明|凡例|(?:各界|名家|專業|好評|聯合)*推薦(?:語|人|序)?|(?:作者|譯者|著者|繪者|編者)(?:簡介|介紹)|關於(?:作者|譯者|本書))[\s】〕］\]：:]*$/;

const saidIn = (paragraphs: StoryPara[]): StoryPara[] => paragraphs.filter((para) => lettersOf(textOf(para)));
const wordsOf = (paragraphs: StoryPara[]): string => paragraphs.map((para) => textOf(para).trim()).join("\n");

/** The texts of a jacket worth asking about, `print` being the letters of the pages of the book. */
export function jacketTexts(stories: JacketStory[], { pages }: Pick<Layout, "pages">, print: string[]): JacketText[] {
  const grams = gramsOf(print.join(""));
  const own = stories
    .map((one) => ({ ...one, paragraphs: saidIn(one.paragraphs) }))
    .filter(({ paragraphs }) => {
      const text = wordsOf(paragraphs);
      if (!paragraphs.length || NO_TEXT.test(text) || (text.length <= CREDIT_MAX && CREDIT.test(text))) return false;
      const letters = lettersOf(text);
      const missing = uncovered(letters, grams).reduce((sum, gap) => sum + gap.length, 0);
      return missing > (1 - SAME) * letters.length;
    })
    .sort((a, b) => a.page - b.page || a.box.x0 - b.box.x0 || a.box.y0 - b.box.y0);
  const joined: JacketStory[] = [];
  for (const one of own) {
    const last = joined.at(-1);
    const size = one.paragraphs[0]!.size ?? 0;
    const isOn = last && last.page === one.page && last.paragraphs.at(-1)!.size === size && Math.abs(last.box.x0 - one.box.x0) < ALIGNED && one.box.y0 - last.box.y1 < NEAR * size;
    if (isOn) joined[joined.length - 1] = { ...last, box: { ...last.box, y1: one.box.y1 }, paragraphs: [...last.paragraphs, ...one.paragraphs] };
    else joined.push(one);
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
  paragraphs: StoryPara[];
}

/** The chapters of the texts that were asked for, by what each was said to be. */
export function jacketChapters(texts: JacketText[], chosen: Readonly<Record<string, JacketKind>>, language?: string): JacketChapter[] {
  return JACKET_KINDS.flatMap((kind) => {
    const own = texts.filter(({ id }) => chosen[id] === kind).map(({ paragraphs }) => paragraphs);
    if (!own.length) return [];
    const [first, ...rest] = own.flat();
    const said = textOf(first!).trim();
    const isPrinted = TITLED.test(said) && rest.length > 0;
    return [{ kind, title: isPrinted ? said.replace(/^[\s【〔［[]+|[\s】〕］\]：:]+$/g, "") : kindTitle(kind, language), isPrinted, paragraphs: isPrinted ? rest : [first!, ...rest] }];
  });
}

/** Tells which texts of the jacket went in, and which of their titles are not in print. */
export function jacketItems(chapters: JacketChapter[]): ReportItem[] {
  if (!chapters.length) return [];
  return [{
    level: "green", code: "jacket-added", message: `已按你的選擇放入書衣文字，共 ${chapters.length} 章`,
    detail: chapters.map(({ title, isPrinted, kind }) => `「${title}」${isPrinted ? "：標題照書衣" : kind === "other" ? "：頁上沒有標題，名稱只在目錄" : "：標題是加上的"}`).join("\n"),
  }];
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
