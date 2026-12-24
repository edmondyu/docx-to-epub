import { parseChineseNumber } from "../rules/chapter-numbers.js";

const CHINESE = "[一二三四五六七八九十]{1,3}";
/** Each way to write a number that opens a line, its number captured. */
const WAYS = [
  /^([0-9０-９]{1,3})[、](?=.)/u,
  /^([0-9０-９]{1,3})[.．](?![0-9０-９])(?=.)/u,
  /^([0-9０-９]{1,3})[)）](?=.)/u,
  /^[（(]([0-9０-９]{1,3})[)）](?=.)/u,
  new RegExp(`^(${CHINESE})[、.．](?=.)`, "u"),
  new RegExp(`^[（(](${CHINESE})[)）](?=.)`, "u"),
  /^([①-⑳])(?=.)/u,
];

function numberOf(line: string): { way: number; n: number } | null {
  const text = line.trim();
  for (const [way, pattern] of WAYS.entries()) {
    const match = pattern.exec(text);
    if (match) return { way, n: /[①-⑳]/.test(match[1]!) ? match[1]!.codePointAt(0)! - 0x245f : (parseChineseNumber(match[1]!) ?? 0) };
  }
  return null;
}

/**
 * The line breaks, by number, before each of a paragraph's numbered lines, which each read as a paragraph:
 * two or more, counting from one in a single way to the last line. Null when it has none; lines before them stay together.
 */
export function numberedLineBreaks(text: string): number[] | null {
  const lines = text.trimEnd().split("\n");
  const numbers = lines.map(numberOf);
  const first = numbers.findIndex((number) => number !== null);
  const counted = numbers.slice(first);
  if (first < 0 || counted.length < 2) return null;
  if (!counted.every((number, i) => number?.n === i + 1 && number.way === counted[0]!.way)) return null;
  const cuts = counted.map((_, i) => first + i - 1);
  return lines.slice(0, first).some((line) => line.trim()) ? cuts : cuts.slice(1);
}
