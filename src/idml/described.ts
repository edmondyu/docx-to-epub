import type { ReportItem } from "../types.js";
import { parsePictureResponse } from "../rules/pictures.js";
import { lettersOf } from "../text/letters.js";
import type { PlacedImage } from "./codes.js";
import { imprintOf } from "./imprint.js";
import { clipped, areaOf, around, likeness, shifted } from "./layout.js";
import { append, pagesOf } from "./lists.js";
import type { JudgedPage } from "./plates.js";
import type { IdmlBook } from "./read.js";
import { textOf } from "./stories.js";

type Book = Pick<IdmlBook, "paragraphs" | "print" | "match" | "layout">;

/** What was described and what is in the book are one picture when they share this much. */
const SAME = 0.8;
/** The letters a description may have, in Chinese or Japanese and in other languages. */
const EAST = { least: 3, most: 40 } as const;
const WEST = { least: 6, most: 160 } as const;
/** The signs of the languages that are written without an alphabet. */
const HAN = /\p{Script=Han}/gu;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
/** Characters that only one of the two ways to write Chinese has, among those a description is likely to use. */
const SIMPLIFIED = /[个们这为来时会对说国书画图车马鸟鱼门问间头实样发见观亲长张东风飞龙龟树叶楼桥灯红绿蓝黄边远过还进运动场广华乐号写与妇儿孙岁节爷妈医师声听词诗]/u;
const TRADITIONAL = /[個們這為來時會對說國書畫圖車馬鳥魚門問間頭實樣發見觀親長張東風飛龍龜樹葉樓橋燈紅綠藍邊遠過還進運動場廣華樂號寫與婦兒孫歲節爺媽醫師聲聽詞詩]/u;
/** What says no more than the plain name, or speaks of what was drawn over the page for the model. */
const EMPTY = /^(?:一[幅張张個个])?(?:圖片|图片|插圖|插图|圖像|图像|照片|相片|圖|图|picture|image|photo(?:graph)?|illustration)[。.]?$/iu;
const ABOUT_MARKS = /(?<![A-Za-z])[PT]\d+(?![A-Za-z0-9])|紅框|红框|藍框|蓝框|\b(?:red|blue) box/iu;

const isHans = (language: string): boolean => /hans|cn|sg/i.test(language);
const countOf = (text: string, sign: RegExp): number => text.match(sign)?.length ?? 0;

/** A description as it can stand in the book, null when it is too long, in another language or tells nothing. */
export function usableDescription(text: string | undefined, language = "zh"): string | null {
  const said = text?.replace(/\s+/g, " ").trim() ?? "";
  if (!said || /[\p{Cc}\p{Cf}<>]/u.test(said) || EMPTY.test(said) || ABOUT_MARKS.test(said)) return null;
  const letters = lettersOf(said).length;
  const [han, kana] = [countOf(said, HAN), countOf(said, KANA)];
  const isChinese = /^zh\b/i.test(language);
  const isJapanese = /^ja\b/i.test(language);
  const { least, most } = isChinese || isJapanese ? EAST : WEST;
  if (letters < least || Array.from(said).length > most) return null;
  if (isChinese) return !kana && han * 2 > letters && !(isHans(language) ? TRADITIONAL : SIMPLIFIED).test(said) ? said : null;
  if (isJapanese) return kana && (han + kana) * 2 > letters ? said : null;
  return han + kana ? null : said;
}

/** What a model says the pictures of the book show, by their files, where it can stand. */
export function descriptionsOf({ print, match, layout }: Book, placed: PlacedImage[], judged: JudgedPage[], language?: string): Map<string, string> {
  const described = new Map<string, string>();
  const shown = new Map<number, PlacedImage[]>();
  for (const one of placed) {
    const number = print[one.page + match.offset]?.number;
    if (number !== undefined) append(shown, number, one);
  }
  for (const { page: { number, candidates, trim }, reply } of judged) {
    const own = shown.get(number);
    if (!own) continue;
    const boxes = new Map(candidates.map(({ id, box }) => [id, box]));
    for (const { parts, description } of parsePictureResponse(reply, candidates)?.pictures ?? []) {
      const said = usableDescription(description, language);
      if (!said) continue;
      const box = parts.map((id) => boxes.get(id)!).reduce(around);
      const same = own.filter((one) => {
        const { left, top } = print[one.page + match.offset]!;
        const seen = layout.pages[one.page] && clipped(shifted(one.box, left, top), trim);
        return seen && areaOf(seen) > 0 && likeness(seen, box) >= SAME;
      });
      // Where two lie on each other, there is no telling which is meant.
      if (same.length === 1 && !described.has(same[0]!.image.href)) described.set(same[0]!.image.href, said);
    }
  }
  return described;
}

/** Tells of the descriptions a model wrote, for someone to read. */
export function describedItems(book: Book, placed: PlacedImage[], used: Map<string, string>): ReportItem[] {
  const rows = placed.flatMap(({ image, page }) => {
    const [text, number] = [used.get(image.href), book.print[page + book.match.offset]?.number];
    return text && number !== undefined ? [{ number, text }] : [];
  }).sort((a, b) => a.number - b.number);
  if (!rows.length) return [];
  return [{
    level: "yellow", code: "pictures-described", message: `有 ${used.size} 幅圖的說明由 AI 按畫面寫成，請核對`,
    detail: rows.map(({ number, text }) => `PDF 第 ${number} 頁：${text}`).join("\n"), pages: pagesOf(rows.map(({ number }) => number)),
  }];
}

/** The mark of a publisher takes no more of the width of the text than this. */
const MARK = 1 / 3;
/** What a publisher is called, or a line that says who it is. */
const PUBLISHER = /出版(?:社|公司|集團|集团|有限公司|事業|事业)|書局|书局|書店|书店|出版\s*[：:]\s*\S|\bpress\b|\bpublish(?:er|ers|ing)\b|\bpublished by\b/iu;
/** A title page is short. */
const TITLE_PAGE_LETTERS = 300;

function markName(language = "zh"): string {
  if (/^zh\b/i.test(language)) return isHans(language) ? "出版社标志" : "出版社標誌";
  return /^ja\b/i.test(language) ? "出版社のロゴ" : "Publisher’s logo";
}

/**
 * The small picture that is the mark of the publisher, by its file: the only one on a title page or an imprint that names a publisher.
 * `first` is the page of the first title, before which the title pages are, and `width` that of the text.
 */
export function publisherMarks(book: Book, placed: PlacedImage[], { first, width, language }: { first: number; width: number; language?: string }): Map<string, string> {
  const imprint = new Set([...imprintOf(book)].map((index) => book.paragraphs[index]!.page));
  const out = new Map<string, string>();
  const byPage = new Map<number, PlacedImage[]>();
  for (const one of placed) append(byPage, one.page, one);
  for (const [page, own] of byPage) {
    const [one, ...others] = own.filter(({ image }) => !image.isCode);
    if (!one || others.length || one.image.alt || one.box.x1 - one.box.x0 > width * MARK) continue;
    const text = book.paragraphs.filter((para) => para.page === page).map(textOf).join("\n");
    const isTitlePage = page < first && lettersOf(text).length <= TITLE_PAGE_LETTERS;
    if ((imprint.has(page) || isTitlePage) && PUBLISHER.test(text)) out.set(one.image.href, markName(language));
  }
  return out;
}
