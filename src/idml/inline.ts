import { HAS_LETTERS } from "../text/letters.js";
import { panguBoundary, panguSpace } from "../text/pangu.js";
import { escapeHtml } from "../text/html.js";
import type { FontClass, PanguOptions } from "../types.js";
import { isAddress, withAddresses } from "./addresses.js";
import type { Inline, Marks } from "./types.js";

export interface InlineContext {
  dominantFont: FontClass;
  /** Whether the running text itself is set in 仿宋, which then says nothing. */
  isFangsongUsual: boolean;
  /** Whether the running text itself is set in a bold font, which then says nothing. */
  isBoldUsual: boolean;
  /** Whether all of it is set bold, for a line that stands out in print by its size. */
  isAllBold?: boolean;
  pangu?: PanguOptions;
  note(id: string): string;
  /** The picture that stands in the line for a letter, nothing for any other. */
  picture?(one: Extract<Inline, { kind: "graphic" }>): string;
  /** Whether links are left out, as in a heading, which the table of contents repeats. */
  isHeading?: boolean;
  /** Whether it is a caption, whose own style tells it from the text. */
  isCaption?: boolean;
  /** Whether the addresses in the text have no links but those of the file. */
  isUnlinked?: boolean;
}

/** The class of what InDesign draws and its file does not have, which the check leaves out. */
export const AUTO = "auto-mark";

/** An underline as print has it, where the sheet makes a highlighter of one. */
export const UNDERLINE = "plain-underline";

const span = (cls: string, html: string): string => `<span class="${cls}">${html}</span>`;

const hasLetters = (html: string): boolean => HAS_LETTERS.test(html.replace(/<[^>]*>|&[^;]*;/g, ""));

/** The class that a run is shown in. The palette has no 仿宋, whose words are set apart from the text as 楷體; its marks alone are not. */
const shownFont = (html: string, { font }: Marks, ctx: InlineContext): FontClass =>
  font !== "f" ? font : ctx.isFangsongUsual || !hasLetters(html) ? ctx.dominantFont : "k";

// The order of wrapping is that of a Word book's runs.
function wrapped(html: string, marks: Marks, ctx: InlineContext): string {
  let out = html;
  const position = marks.position ?? marks.shift;
  if (position) out = position === "super" ? `<sup>${out}</sup>` : `<sub>${out}</sub>`;
  if (marks.italic) out = span("italic", out);
  if ((ctx.isAllBold || (marks.bold && !ctx.isBoldUsual)) && !ctx.isHeading) out = span("bold", out);
  if (marks.underline && !ctx.isHeading) out = marks.underline === "highlight" ? `<u>${out}</u>` : `<u class="${UNDERLINE}">${out}</u>`;
  if (marks.strike) out = span("line-through", out);
  if (marks.dots) out = span("emphasis-dot", out);
  const font = shownFont(html, marks, ctx);
  // Of the fonts a title may have, only 楷體 tells something, and that of its signs alone does not.
  if (font !== ctx.dominantFont && (!ctx.isHeading || (marks.font === "k" && hasLetters(html)))) out = span(`${font}font`, out);
  return out;
}

const HAN = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}`;
const SIGNS = String.raw`\u2014\u2026\u3000-\u303f\uff00-\uffef`;
/** Chinese, or a sign that only it has. */
const CHINESE = new RegExp(String.raw`[${HAN}\u3000-\u303f\uff00-\uffef]`, "u");
const LETTERS = String.raw`\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Hebrew}`;
/** Words of another script, with the signs and the numbers among them. */
const FOREIGN = new RegExp(String.raw`([^${HAN}${SIGNS}]*[${LETTERS}][^${HAN}${SIGNS}]*)`, "u");

/** Chinese has no italics: what print slants is in 楷體, and only the foreign words among it stay slanted. */
function upright(inlines: Inline[], ctx: InlineContext): Inline[] {
  // In a book set in 楷體 that tells nothing.
  if (ctx.dominantFont === "k" && !ctx.isCaption) return inlines;
  const isAll = ctx.isCaption && inlines.every((one) => one.kind !== "text" || !one.text.trim() || one.marks.italic) && inlines.some((one) => one.kind === "text" && CHINESE.test(one.text));
  const isChinese = (one: Inline | undefined): boolean => one?.kind === "text" && one.marks.italic && CHINESE.test(one.text);
  return inlines.flatMap((one, at): Inline[] => {
    if (one.kind !== "text" || !one.marks.italic) return [one];
    if (isAll) return [{ ...one, marks: { ...one.marks, italic: false } }];
    // A number is of the words beside it.
    if (!isChinese(one) && (FOREIGN.test(one.text) || ![inlines[at - 1], inlines[at + 1]].some(isChinese))) return [one];
    const marks = { ...one.marks, italic: false, font: ctx.isCaption ? one.marks.font : ("k" as const) };
    if (one.marks.ruby !== null) return [{ ...one, marks }];
    // Every second piece is foreign.
    return one.text.split(FOREIGN).flatMap((text, i): Inline[] => (text ? [{ ...one, text, marks: i % 2 ? one.marks : marks }] : []));
  });
}

/** The inner XHTML of a paragraph, without the space around it. */
export function inlinesHtml(inlines: Inline[], ctx: InlineContext): string {
  let html = "";
  let previous = "";
  let link: string | null = null;
  const linkTo = (next: string | null): void => {
    const target = next !== null && !ctx.isHeading && isAddress(next) ? next : null;
    if (target === link) return;
    if (link !== null) html += "</a>";
    if (target !== null) html += `<a href="${escapeHtml(target)}">`;
    link = target;
  };
  for (const one of trimmed(upright(ctx.isHeading || ctx.isUnlinked ? inlines : withAddresses(inlines), ctx))) {
    if (one.kind !== "text") {
      linkTo(null);
      if (one.kind === "break") html += "<br/>";
      else if (one.kind === "gap") html += "\u3000";
      else if (one.kind === "note") html += ctx.note(one.id);
      else html += ctx.picture?.(one) ?? "";
      if (one.kind !== "graphic") previous = "";
      continue;
    }
    let text = one.text.replace(/ {2,}/g, " ");
    if (ctx.pangu) {
      text = panguSpace(text, ctx.pangu);
      if (text && panguBoundary(previous.slice(-1), text[0]!, ctx.pangu)) {
        // The space before a link is none of it, nor that before what is above or below the line.
        if (link === null && (one.marks.link !== null || one.marks.position || one.marks.shift)) html += " ";
        else text = ` ${text}`;
      }
    }
    linkTo(one.marks.link);
    if (text) previous = text;
    const { ruby } = one.marks;
    if (one.isAuto) {
      html += span(AUTO, escapeHtml(text));
      continue;
    }
    if (one.isBlank || one.isArrow) html += wrapped(span(AUTO, escapeHtml(text)), one.marks, ctx);
    else html += text.trim() ? wrapped(ruby === null ? escapeHtml(text) : `<ruby>${escapeHtml(text)}<rt>${escapeHtml(ruby)}</rt></ruby>`, one.marks, ctx) : text;
  }
  linkTo(null);
  // One line goes on under words set in two ways.
  for (let last = ""; last !== html;) {
    last = html;
    html = html.replace(/(<u(?: [^>]*)?>)((?:(?!<\/?u[ >]).)*)<\/u>\1/gs, "$1$2");
  }
  return html;
}

/** Without the spaces, tabs and line breaks at either end. */
function trimmed(inlines: Inline[]): Inline[] {
  const out = [...inlines];
  const isBlank = (one: Inline | undefined): boolean => one !== undefined && (one.kind === "break" || one.kind === "gap" || (one.kind === "text" && !one.text.trim()));
  while (isBlank(out[0])) out.shift();
  while (isBlank(out.at(-1))) out.pop();
  const [first] = out;
  if (first?.kind === "text") out[0] = { ...first, text: first.text.trimStart() };
  const last = out.at(-1);
  if (last?.kind === "text") out[out.length - 1] = { ...last, text: last.text.trimEnd() };
  return out;
}
