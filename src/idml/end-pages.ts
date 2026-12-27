import { append } from "./lists.js";
import { lettersOf } from "./print.js";
import type { BookPara } from "./read.js";
import { notesOf, textOf } from "./stories.js";

/** What says less than this is the last of the text, as a name or a date. */
const LEAST = 20;

/**
 * The pages after the end of the last chapter that have words of their own, as what the book is about or a verse, and are no part of that chapter.
 * `body` is the size of the text, `isTitle` tells of the titles, and `isOther` of what is of the imprint or of a list of contents.
 */
export function endPages(paragraphs: BookPara[], body: number, { isOpener, isTitle, isOther }: Record<"isOpener" | "isTitle" | "isOther", (index: number) => boolean>): Set<number> {
  const last = paragraphs.reduce((most, { page }, index) => (isOpener(index) ? Math.max(most, page) : most), -1);
  if (last < 0) return new Set();
  const onPage = new Map<number, number[]>();
  paragraphs.forEach((para, index) => {
    if (!isOther(index) || para.page <= last) append(onPage, para.page, index);
  });
  const storyPages = new Map<string, Set<number>>();
  for (const { story, page } of paragraphs) storyPages.set(story, (storyPages.get(story) ?? new Set()).add(page));
  const out: number[] = [];
  for (const [page, own] of [...onPage].sort(([a], [b]) => b - a)) {
    if (page <= last) break;
    const said = own.map((index) => paragraphs[index]!).filter((para) => !para.isPicture && lettersOf(textOf(para)));
    const words = said.filter(({ isCaption }) => !isCaption);
    // A page of pictures may be of the chapter before it, or of what comes after it.
    if (!words.length) continue;
    const [first] = said;
    const isApart = !own.some(isTitle) && said.every((para) => para.table === null && !notesOf(para).length)
      && (said.every(({ isPlaced, story }) => isPlaced && storyPages.get(story)!.size === 1) || (first!.startsPage && said.every(({ size, story }) => story === first!.story && size !== body)));
    if (!isApart) break;
    if (words.reduce((sum, para) => sum + lettersOf(textOf(para)).length, 0) >= LEAST) out.push(page);
  }
  // Without running text before them there is no telling where a chapter ends.
  const first = Math.min(...out);
  const before = paragraphs.filter((para, index) => para.page >= last && para.page < first && !isOpener(index) && !para.isPicture && lettersOf(textOf(para)));
  return new Set(before.some(({ isPlaced }) => !isPlaced) ? out : []);
}
