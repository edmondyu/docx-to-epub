import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";

/** The room print leaves to write an answer in is this, however many lines it has, as nobody writes in an EPUB. */
export const ANSWER_SPACE = "m-top-1em50";

const QUESTION = /[？?]\s*[）)]?\s*$/;
const TO_FILL = /＿|_{3,}/;
/** An entry with a number that asks for something, as 3. 請分享。 */
const TASK = /^\s*[（(]?(?:\d{1,2}|[a-zA-Z]|[一二三四五六七八九十]{1,3})[）).．、]\s*(?:.*[？?]|[請请試试])/u;
/** What someone says in a story is asked of someone else there. */
const SAID = /「[^」]*」|『[^』]*』|“[^”]*”/g;
/** Questions with no number are followed by a change of scene in a novel, but by room for answers where so many of the blank lines of a book are. */
const SHARE = 1 / 3;
const LEAST = 4;

/** A line in bold begins something new, and keeps the space print has above it. */
const isAllBold = ({ inlines }: BookPara): boolean => inlines.every((one) => one.kind !== "text" || !one.text.trim() || one.marks.bold);

/** The paragraphs that follow the room for an answer, `runs` being those with nothing between them. */
export function answered(runs: BookPara[][]): Set<BookPara> {
  const blank = runs.flatMap((run) => run.flatMap((para, at) => (at && para.blanks > 0 && run[at - 1]!.story === para.story ? [{ para, before: textOf(run[at - 1]!) }] : [])));
  const asked = blank.filter(({ before }) => QUESTION.test(before)).length;
  const isUsual = asked >= LEAST && asked >= SHARE * blank.length;
  return new Set(blank.filter(({ para, before }) => !isAllBold(para) && (TASK.test(before.replace(SAID, "")) || TO_FILL.test(before) || (isUsual && QUESTION.test(before)))).map(({ para }) => para));
}
