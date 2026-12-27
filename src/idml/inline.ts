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
  /** Whether the addresses in the text have no links but those of the file. */
  isUnlinked?: boolean;
}

/** The class of what InDesign draws and its file does not have, which the check leaves out. */
export const AUTO = "auto-mark";

/** An underline as print has it, where the sheet makes a highlighter of one. */
export const UNDERLINE = "plain-underline";

const span = (cls: string, html: string): string => `<span class="${cls}">${html}</span>`;

/** The class that a run is shown in. The palette has no 仿宋, whose words are set apart from the text as 楷體; its marks alone are not. */
const shownFont = (html: string, { font }: Marks, ctx: InlineContext): FontClass =>
  font !== "f" ? font : ctx.isFangsongUsual || !HAS_LETTERS.test(html.replace(/<[^>]*>|&[^;]*;/g, "")) ? ctx.dominantFont : "k";

// The order of wrapping is that of a Word book's runs.
function wrapped(html: string, marks: Marks, ctx: InlineContext): string {
  let out = html;
  if (marks.position) out = marks.position === "super" ? `<sup>${out}</sup>` : `<sub>${out}</sub>`;
  if (marks.italic) out = span("italic", out);
  if ((ctx.isAllBold || (marks.bold && !ctx.isBoldUsual)) && !ctx.isHeading) out = span("bold", out);
  if (marks.underline && !ctx.isHeading) out = marks.underline === "highlight" ? `<u>${out}</u>` : `<u class="${UNDERLINE}">${out}</u>`;
  if (marks.strike) out = span("line-through", out);
  if (marks.dots) out = span("emphasis-dot", out);
  const font = shownFont(html, marks, ctx);
  if (font !== ctx.dominantFont && !ctx.isHeading) out = span(`${font}font`, out);
  return out;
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
  for (const one of trimmed(ctx.isHeading || ctx.isUnlinked ? inlines : withAddresses(inlines))) {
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
        // The space before a link is none of it.
        if (link === null && one.marks.link !== null) html += " ";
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
