import type { ReportItem } from "../types.js";
import { inLanguage, isChinese, isHans, isJapanese } from "../text/language.js";
import { lettersOf, unspaced } from "../text/letters.js";
import type { PlacedImage } from "./codes.js";
import { imprintPagesOf } from "./imprint.js";
import { append, pagesOf } from "./lists.js";
import type { IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import { told } from "./structure.js";
import { TITLE_PAGE_LETTERS, mainTitle } from "./title-page.js";
import { printedAt } from "./untold.js";

type Book = Pick<IdmlBook, "paragraphs" | "print" | "match">;

/** The letters a description may have, in Chinese or Japanese and in other languages. */
const EAST = { least: 3, most: 40 } as const;
const WEST = { least: 6, most: 160 } as const;
/** And so many words in those others. */
const WORDS = { least: 3, most: 25 } as const;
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

/** What says only that there is a picture, before what it shows, and the stop after it. */
const AROUND = /^(?:(?:圖|图|畫面|画面)中(?:可見|可见|有)?[，,：:]?|(?:這|这)是一[幅張张]|(?:a |the )?(?:picture|image|photo(?:graph)?|illustration) of )|(?<!\.)[。.]$/giu;

/** A description as it can stand in the book, null when it is too long, in another language or tells nothing. */
export function usableDescription(text: string | undefined, language = "zh"): string | null {
  const said = text?.replace(/\s+/g, " ").trim().replace(AROUND, "").trim() ?? "";
  if (!said || /[\p{Cc}\p{Cf}<>]/u.test(said) || EMPTY.test(said) || ABOUT_MARKS.test(said)) return null;
  const letters = lettersOf(said).length;
  const [han, kana] = [countOf(said, HAN), countOf(said, KANA)];
  const { least, most } = isChinese(language) || isJapanese(language) ? EAST : WEST;
  if (letters < least || Array.from(said).length > most) return null;
  if (isChinese(language)) return !kana && han * 2 > letters && !(isHans(language) ? TRADITIONAL : SIMPLIFIED).test(said) ? said : null;
  if (isJapanese(language)) return kana && (han + kana) * 2 > letters ? said : null;
  const words = said.split(" ").length;
  return han + kana || words < WORDS.least || words > WORDS.most ? null : said;
}

/** Tells of the descriptions that a model wrote, for someone to read. */
export function describedItems(book: Book, placed: PlacedImage[], described: ReadonlyMap<string, string>): ReportItem[] {
  const own = placed.flatMap((one) => (described.has(one.image.href) ? [{ number: printedAt(book, one).number, said: `：${described.get(one.image.href)}` }] : []));
  return told("pictures-described", `有 ${own.length} 幅圖的說明由 AI 按畫面寫成，請核對`, own.sort((a, b) => a.number - b.number));
}

/** The mark of a publisher takes no more of the width of the text than this. */
const MARK = 1 / 3;
/** A line that is the name of a publisher, or says who that is, without the spaces that set its letters apart. */
const PUBLISHER = /(?:出版(?:社|公司|集團|集团|事業|事业)?|書局|书局|書店|书店|press|publish(?:ers?|ing))(?:(?:股份)?有限公司|,?(?:ltd|limited|inc)\.?)?$|^(?:出版(?:社|者|發行|发行)?|publisher|publishedby)[：:—–|｜／/]+[^：:—–|｜／/]/iu;
/** Whoever else may have a mark on such a page. */
const OTHERS = /資助|资助|贊助|赞助|藝術發展局|艺术发展局|基金會|基金会|\bFSC\b|sponsor|funded|supported by/iu;
/** What a model calls a mark. */
const MARK_SAID = /標[誌志識]|标[志识]|徽|商標|商标|ロゴ|\blogo\b|\bmark\b|emblem/iu;

const markName = (language = "zh"): string => inLanguage(language, { hant: "出版社或書系標誌", hans: "出版社或书系标志", ja: "出版社またはシリーズのロゴ", other: "Logo of the publisher or series" });

/**
 * The small picture that is the mark of the publisher, by its file: the only one on an imprint, or on a page with the title of the book,
 * that names a publisher and nobody else who may have one, unless `described` says that it is something else.
 * `first` is the page of the first title, before which the title pages are, and `width` that of the text.
 */
export function publisherMarks(book: Book, placed: PlacedImage[], described: ReadonlyMap<string, string>, { title, first, width, language }: { title: string; first: number; width: number; language?: string }): Map<string, string> {
  const imprint = imprintPagesOf(book);
  const name = lettersOf(mainTitle(title));
  const out = new Map<string, string>();
  const byPage = new Map<number, PlacedImage[]>();
  for (const one of placed) append(byPage, one.page, one);
  for (const [page, own] of byPage) {
    if (page >= first && !imprint.has(page)) continue;
    const [one, ...others] = own.filter(({ image }) => !image.isCode);
    if (!one || others.length || one.image.alt || one.box.x1 - one.box.x0 > width * MARK) continue;
    const said = described.get(one.image.href);
    if (said && !MARK_SAID.test(said)) continue;
    const text = book.paragraphs.filter((para) => para.page === page).map(textOf).join("\n");
    const letters = lettersOf(text);
    const isOfBook = imprint.has(page) || (letters.length <= TITLE_PAGE_LETTERS && !!name && letters.includes(name));
    if (isOfBook && !OTHERS.test(text) && text.split("\n").some((line) => PUBLISHER.test(unspaced(line)))) out.set(one.image.href, markName(language));
  }
  return out;
}

/** Tells which pictures were taken for that mark. */
export function markItems(book: Book, placed: PlacedImage[], marks: ReadonlyMap<string, string>): ReportItem[] {
  const pages = pagesOf(placed.flatMap((one) => (marks.has(one.image.href) ? [printedAt(book, one).number] : [])));
  return pages.length ? [{ level: "green", code: "publisher-marks", message: `有 ${marks.size} 幅書名頁或版權頁的小圖當作出版社或書系標誌，圖片說明已照此寫；如不是，請更改`, detail: `PDF 第 ${pages.join("、")} 頁`, pages }] : [];
}
