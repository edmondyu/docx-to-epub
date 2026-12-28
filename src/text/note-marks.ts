import { parseChineseNumber } from "../rules/chapter-numbers.js";

const DIGITS = "[0-9０-９]{1,3}";
const NUMBER = `(${DIGITS}|[一二三四五六七八九十百]{1,4})`;
const CIRCLED = "[①-⑳㉑-㉟㊱-㊿]";
const RAISED = "[⁰¹²³⁴-⁹]";
/** What makes digits a count, a date or a name rather than the number of a note. */
const UNITS =
  "年月日號号時时分秒點点章節节回卷冊册頁页集部篇條条項项個个位名人次歲岁樓楼層层室路元塊块天週周倍度成米公里呎尺寸斤克噸吨萬万億亿千百十級级班屆届隻只張张件本輛辆架艘座棟栋間间家杯瓶碗口句字行段步種种類类組组款支枝根雙双對对份場场輪轮局球＋+=＝×÷";

/** The first of each row of numbers in circles, what it counts from, and how many there are. */
const CIRCLE_ROWS = [[0x2460, 1, 20], [0x24eb, 11, 10], [0x24f5, 1, 10], [0x2776, 1, 10], [0x2780, 1, 10], [0x278a, 1, 10], [0x3251, 21, 15], [0x32b1, 36, 15]] as const;
export const CIRCLED_SIGN = new RegExp(`[${CIRCLE_ROWS.map(([first, , count]) => `${String.fromCharCode(first)}-${String.fromCharCode(first + count - 1)}`).join("")}]`, "g");
/** The number a sign has in its circle, white or black. */
export function circledNumber(sign: string): number | null {
  const code = sign.charCodeAt(0);
  const row = CIRCLE_ROWS.find(([first, , count]) => sign.length === 1 && code >= first && code < first + count);
  return row ? code - row[0] + row[1] : null;
}

/** Each way authors write the number of a note in the text, the surest first. */
export type MarkStyle = "raised" | "bracketed" | "noted" | "circled" | "parenthesised" | "bare";
export const MARK_STYLES: MarkStyle[] = ["raised", "bracketed", "noted", "circled", "parenthesised", "bare"];
/** The ways that rarely mean anything but a note. */
export const SURE_STYLES: MarkStyle[] = ["raised", "bracketed", "noted"];

const PATTERNS: [MarkStyle, RegExp][] = [
  ["raised", new RegExp(`${RAISED}+`, "gu")],
  ["bracketed", new RegExp(`[[［〔【]\\s*[註注]?\\s*${NUMBER}\\s*[\\]］〕】]`, "gu")],
  ["noted", new RegExp(`[（(]\\s*[註注]\\s*${NUMBER}\\s*[)）]`, "gu")],
  ["circled", new RegExp(CIRCLED, "gu")],
  ["parenthesised", new RegExp(`[（(]\\s*${NUMBER}\\s*[)）]`, "gu")],
  [
    "bare",
    new RegExp(`(?<=[\\p{Script=Han}\\u3000-\\u303f！-／：-＠」』”])(?<![第共比])(${DIGITS})(?![0-9０-９A-Za-z)）\\]］〕】]|[.．,，:：/%％~～-][0-9０-９]|\\s*[${UNITS}%％])`, "gu"),
  ],
];
const RAISED_RUN = new RegExp(`^[[［（(]?\\s*[註注]?\\s*${NUMBER}\\s*[\\]］）)]?$`, "u");

export interface NoteMark {
  style: MarkStyle;
  n: number;
  /** Where it stands in the text, and all of it, brackets included. */
  at: number;
  mark: string;
}

const valueOf = (digits: string): number => parseChineseNumber(digits.normalize("NFKC")) ?? NaN;

/** The marks in a text that may refer to notes; `isRaised` says which of its characters are superscript. */
export function noteMarks(text: string, isRaised: boolean[] = []): NoteMark[] {
  const marks: NoteMark[] = [];
  for (let at = 0; at < text.length; at += 1) {
    if (!isRaised[at]) continue;
    let end = at;
    while (isRaised[end]) end += 1;
    const mark = text.slice(at, end);
    const digits = RAISED_RUN.exec(mark.trim())?.[1];
    if (digits) marks.push({ style: "raised", n: valueOf(digits), at, mark });
    at = end;
  }
  for (const [style, pattern] of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const at = match.index;
      const [mark] = match;
      if (isRaised.slice(at, at + mark.length).some(Boolean)) continue;
      marks.push({ style, n: valueOf(match[1] ?? mark), at, mark });
    }
  }
  return marks.sort((a, b) => a.at - b.at);
}

const STARTS = [
  `[[［〔【（(]\\s*[註注]?\\s*${NUMBER}\\s*[\\]］〕】）)]\\s*[:：.．、]?\\s*`,
  `[註注]\\s*${NUMBER}\\s*[:：.．、\\s]\\s*`,
  `(${CIRCLED}|${RAISED}+)\\s*[:：.．、]?\\s*`,
  `${NUMBER}\\s*[.．、:：)）](?![0-9０-９])\\s*`,
  `(${DIGITS})(?![0-9０-９年月日%％.．])\\s*`,
].map((start) => new RegExp(`^\\s*${start}(?=\\S)`, "u"));

/** The number a note opens with and how much of the text it takes up, null when it opens with none. */
export function noteStart(text: string): { n: number; prefix: string } | null {
  for (const pattern of STARTS) {
    const match = pattern.exec(text);
    if (match) return { n: valueOf(match[1]!), prefix: match[0] };
  }
  return null;
}
