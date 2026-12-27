import { isNumberedTitle } from "../rules/chapter-numbers.js";
import type { ParaInfo } from "../types.js";
import { bodyLook, isMatter, isNumber, isTitleStyle } from "./headings.js";
import { mainOf } from "./lists.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";
import { fontOf } from "./title-groups.js";

/** Sizes this near to each other, in those of the text, are one. */
const SAME_SIZE = 0.02;
/** So many points of room are none. */
const NO_ROOM = 1;
/** The end of a sentence, whatever closes after it. */
const SENTENCE = /。[」』”’）)]*\s*$/;

/** How a line is set but for its size, as whoever reads sees it. */
const settingOf = (para: BookPara): string => [para.bold, para.align, fontOf(para), para.look.left, para.look.first, para.look.colour, para.look.isShaded, (para.colours ?? []).join()].join("|");

/** Tells whether a line is set as the text of its book is, with no room of its own over it. */
export function plainness(infos: ParaInfo[], paragraphs: BookPara[]): (at: number) => boolean {
  const { size: body } = bodyLook(infos);
  const letters = new Map<string, number>();
  const isSameSize = (at: number): boolean => Math.abs((paragraphs[at]!.size ?? body) - body) <= SAME_SIZE * body;
  infos.forEach(({ headingLevel, inTable, text }, at) => {
    const para = paragraphs[at]!;
    if (headingLevel || inTable || para.isPicture || para.isCaption || !isSameSize(at)) return;
    const setting = settingOf(para);
    letters.set(setting, (letters.get(setting) ?? 0) + text.length);
  });
  const usual = mainOf(letters);
  const hasRoom = (at: number): boolean => paragraphs[at]!.blanks > 0 || paragraphs[at]!.look.before > NO_ROOM || (paragraphs[at - 1]?.look.after ?? 0) > NO_ROOM;
  return (at) => body > 0 && isSameSize(at) && settingOf(paragraphs[at]!) === usual && !hasRoom(at);
}

/**
 * Makes text of what only the name of its style calls a title: lines that print sets as the text around them, and sentences
 * no larger or bolder than that, which open no page.
 * Those the printed contents has stay. Set on `infos`; gives the lines that may be titles yet.
 */
export function dropPlainTitles(infos: ParaInfo[], paragraphs: BookPara[], listed: ReadonlySet<number>, joined: ReadonlyMap<number, number>, loose: Map<number, unknown>): Set<number> {
  const isPlain = plainness(infos, paragraphs);
  const { size: body, bold } = bodyLook(infos);
  const inJoined = new Set([...joined].flat());
  const hasRoomUnder = (at: number): boolean => paragraphs[at]!.look.after > NO_ROOM || (paragraphs[at + 1]?.blanks ?? 0) > 0 || (paragraphs[at + 1]?.look.before ?? 0) > NO_ROOM;
  const maybe = new Set<number>();
  for (const { index: at, headingLevel, styleName, text, pageBreakBefore } of infos) {
    if (!headingLevel || pageBreakBefore || listed.has(at) || inJoined.has(at) || !isTitleStyle(styleName) || !textOf(paragraphs[at]!).trim()) continue;
    const { size, bold: isBold } = paragraphs[at]!;
    const isSentence = SENTENCE.test(text) && (size ?? body) <= body * (1 + SAME_SIZE) && (!isBold || bold === "true");
    const isAsText = isPlain(at) && !hasRoomUnder(at) && !isMatter({ text }) && !isNumber(text) && !isNumberedTitle(text);
    if (!isSentence && !isAsText) continue;
    infos[at]!.headingLevel = 0;
    loose.delete(at);
    maybe.add(at);
  }
  return maybe;
}
