import type { ReportItem } from "../types.js";
import { inLanguage, isChinese, isHans, isJapanese } from "../text/language.js";
import { lettersOf } from "../text/letters.js";
import type { PlacedImage } from "./codes.js";
import { imprintPagesOf } from "./imprint.js";
import { append } from "./lists.js";
import type { IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import { told } from "./structure.js";
import { TITLE_PAGE_LETTERS } from "./title-page.js";
import { printedAt } from "./untold.js";

type Book = Pick<IdmlBook, "paragraphs" | "print" | "match">;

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

const countOf = (text: string, sign: RegExp): number => text.match(sign)?.length ?? 0;

/** A description as it can stand in the book, null when it is too long, in another language or tells nothing. */
export function usableDescription(text: string | undefined, language = "zh"): string | null {
  const said = text?.replace(/\s+/g, " ").trim() ?? "";
  if (!said || /[\p{Cc}\p{Cf}<>]/u.test(said) || EMPTY.test(said) || ABOUT_MARKS.test(said)) return null;
  const letters = lettersOf(said).length;
  const [han, kana] = [countOf(said, HAN), countOf(said, KANA)];
  const { least, most } = isChinese(language) || isJapanese(language) ? EAST : WEST;
  if (letters < least || Array.from(said).length > most) return null;
  if (isChinese(language)) return !kana && han * 2 > letters && !(isHans(language) ? TRADITIONAL : SIMPLIFIED).test(said) ? said : null;
  if (isJapanese(language)) return kana && (han + kana) * 2 > letters ? said : null;
  return han + kana ? null : said;
}

/** Tells of the descriptions that a model wrote, for someone to read. */
export function describedItems(book: Book, placed: PlacedImage[], described: ReadonlyMap<string, string>): ReportItem[] {
  const own = placed.flatMap((one) => (described.has(one.image.href) ? [{ number: printedAt(book, one).number, said: `：${described.get(one.image.href)}` }] : []));
  return told("pictures-described", `有 ${own.length} 幅圖的說明由 AI 按畫面寫成，請核對`, own.sort((a, b) => a.number - b.number));
}

/** The mark of a publisher takes no more of the width of the text than this. */
const MARK = 1 / 3;
/** What a publisher is called, or a line that says who it is. */
const PUBLISHER = /出版(?:社|公司|集團|集团|有限公司|事業|事业)|書局|书局|書店|书店|出版\s*[：:]\s*\S|\bpress\b|\bpublish(?:er|ers|ing)\b|\bpublished by\b/iu;

const markName = (language = "zh"): string => inLanguage(language, { hant: "出版社標誌", hans: "出版社标志", ja: "出版社のロゴ", other: "Publisher’s logo" });

/**
 * The small picture that is the mark of the publisher, by its file: the only one on a title page or an imprint that names a publisher.
 * `first` is the page of the first title, before which the title pages are, and `width` that of the text.
 */
export function publisherMarks(book: Book, placed: PlacedImage[], { first, width, language }: { first: number; width: number; language?: string }): Map<string, string> {
  const imprint = imprintPagesOf(book);
  const out = new Map<string, string>();
  const byPage = new Map<number, PlacedImage[]>();
  for (const one of placed) append(byPage, one.page, one);
  for (const [page, own] of byPage) {
    if (page >= first && !imprint.has(page)) continue;
    const [one, ...others] = own.filter(({ image }) => !image.isCode);
    if (!one || others.length || one.image.alt || one.box.x1 - one.box.x0 > width * MARK) continue;
    const text = book.paragraphs.filter((para) => para.page === page).map(textOf).join("\n");
    if ((imprint.has(page) || lettersOf(text).length <= TITLE_PAGE_LETTERS) && PUBLISHER.test(text)) out.set(one.image.href, markName(language));
  }
  return out;
}
