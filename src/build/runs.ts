import type { Element } from "@xmldom/xmldom";
import { W, ancestor, isLineBreak, isOn, isOutsideContent, leafText, symChar, wAttr, wChild } from "../docx/xml.js";
import { escapeHtml } from "../text/html.js";
import { panguBoundary, panguSpace } from "../text/pangu.js";
import type { FontClass, RunContext } from "../types.js";

// Properties hold no text, only w:tab settings.
const PROPERTIES = new Set(["pPr", "rPr"]);
const LEAVES = new Set(["t", "br", "cr", "tab", "noBreakHyphen", "sym", "ruby", "footnoteReference"]);

const KAI = ["kai", "楷"];
const SANS = ["sans", "gothic", "hei", "黑", "ゴシック", "jinxuan", "金萱"];
const SERIF = ["ming", "mincho", "明", "宋", "song", "serif", "cream", "minion", "times", "georgia"];

interface Inline {
  node: Element;
  /** The properties of the run that holds the node. */
  rPr: Element | null;
}

/** The text and reference elements of a paragraph, in document order. */
function* inlineContent(root: Element): Generator<Inline> {
  // One frame per open element: the next child to visit, and the properties of the run around it.
  const frames: { next: Element["firstChild"]; rPr: Element | null }[] = [{ next: root.firstChild, rPr: null }];
  while (frames.length) {
    const frame = frames.at(-1)!;
    const child = frame.next;
    if (!child) {
      frames.pop();
      continue;
    }
    frame.next = child.nextSibling;
    if (child.nodeType !== 1) continue;
    const node = child as Element;
    const name = node.namespaceURI === W ? node.localName! : "";
    if (PROPERTIES.has(name) || isOutsideContent(node)) continue;
    if (LEAVES.has(name)) yield { node, rPr: frame.rPr };
    else frames.push({ next: node.firstChild, rPr: name === "r" ? wChild(node, "rPr") : frame.rPr });
  }
}

/** The visible text of a paragraph, for matching markers. */
export function paragraphText(p: Element): string {
  let text = "";
  for (const { node } of inlineContent(p)) {
    const leaf = leafText(node);
    if (leaf !== null) text += leaf;
    // The annotation is not part of the text a marker or title is read from.
    else if (node.localName === "ruby") text += paragraphText(wChild(node, "rubyBase") ?? node);
    else if (isLineBreak(node)) text += "\n";
  }
  return text;
}

function fontClass(rPr: Element | null): FontClass {
  const fonts = wChild(rPr, "rFonts");
  // The East Asian face comes first, as the text is mostly CJK.
  const name = ["eastAsia", "ascii", "hAnsi", "cs"]
    .map((attr) => wAttr(fonts, attr))
    .find(Boolean);
  if (!name) return "m";
  const family = name.split(",")[0]!.trim().replace(/^["']+|["']+$/g, "").toLowerCase();
  const matches = (keys: string[]): boolean => keys.some((key) => family.includes(key));
  if (matches(KAI)) return "k";
  if (matches(SANS)) return "g";
  if (matches(SERIF)) return "m";
  return name.toLowerCase().includes("sans") ? "g" : "m";
}

/** The font class that holds the most characters, which is the body font. */
export function dominantFontClass(paragraphs: Element[]): FontClass {
  const tally = new Map<FontClass, number>();
  for (const p of paragraphs) {
    for (const { node, rPr } of inlineContent(p)) {
      if (node.localName !== "t") continue;
      const font = fontClass(rPr);
      tally.set(font, (tally.get(font) ?? 0) + Array.from(node.textContent ?? "").length);
    }
  }
  return [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "m";
}

// Emphasis is what the run sets itself: a style's bold, as on headings, is the style sheet's job.
export function runToggle(rPr: Element | null, prop: string): boolean {
  const element = wChild(rPr, prop);
  // "none" is how w:u is switched off.
  return element !== null && isOn(element) && wAttr(element, "val") !== "none";
}

/** The run's colour as RRGGBB, null for body colour: unset, auto or near black. */
function runColour(rPr: Element | null): string | null {
  const value = (wAttr(wChild(rPr, "color"), "val") ?? "").trim();
  if (!/^[0-9a-f]{6}$/i.test(value)) return null;
  const channels = [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16));
  return Math.max(...channels) <= 0x40 ? null : value.toUpperCase();
}

const span = (cls: string, html: string): string => `<span class="${cls}">${html}</span>`;

/** The class for each w:em mark; one unknown is set as the plain dot, as none may be lost. */
const EMPHASIS: Record<string, string> = { comma: "emphasis-comma", circle: "emphasis-circle" };

// The order of wrapping, from the inside out, is that of the reference build.
function wrapEmphasis(html: string, rPr: Element | null, ctx: RunContext): string {
  if (!html) return html;
  const on = (prop: string): boolean => runToggle(rPr, prop);
  let out = html;
  const align = wAttr(wChild(rPr, "vertAlign"), "val");
  if (align === "superscript") out = `<sup>${out}</sup>`;
  else if (align === "subscript") out = `<sub>${out}</sub>`;
  if (on("i")) out = span("italic", out);
  if (on("b")) out = span("bold", out);
  if (on("u")) out = `<u>${out}</u>`;
  if (on("strike") || on("dstrike")) out = span("line-through", out);
  if (on("em")) out = span(EMPHASIS[wAttr(wChild(rPr, "em"), "val") ?? ""] ?? "emphasis-dot", out);
  const font = fontClass(rPr);
  if (font !== ctx.dominantFont) out = span(`${font}font`, out);
  const colour = runColour(rPr);
  // A link has a colour of its own in every reader.
  if (colour && !(rPr && ancestor(rPr, "hyperlink"))) ctx.colours.add(colour);
  return out;
}

/**
 * Rejoins underlining split at a note marker, whose run carries none,
 * and between adjacent runs.
 */
const healUnderline = (html: string): string =>
  html.replace(/<\/u>((?:<sup>.*?<\/sup>)+)<u>/gs, "$1").replaceAll("</u><u>", "");

/** The inline XHTML of an element's runs, with `state.prev` the last text emitted, for 盤古之白. */
function inlineHtml(root: Element, ctx: RunContext, state: { prev: string }): string {
  let html = "";
  for (const { node, rPr } of inlineContent(root)) {
    if (node.localName === "t") {
      let text = node.textContent ?? "";
      if (ctx.pangu) {
        text = panguSpace(text, ctx.pangu);
        if (text && panguBoundary(state.prev.slice(-1), text[0]!, ctx.pangu)) text = ` ${text}`;
      }
      if (text) state.prev = text;
      html += wrapEmphasis(escapeHtml(text), rPr, ctx);
    } else if (node.localName === "br" || node.localName === "cr") {
      if (isLineBreak(node)) html += "<br/>";
      state.prev = "";
    } else if (node.localName === "tab") {
      html += " ";
      state.prev = "";
    } else if (node.localName === "noBreakHyphen") {
      html += wrapEmphasis("\u2011", rPr, ctx);
      state.prev = "\u2011";
    } else if (node.localName === "sym") {
      // A private-use glyph is left out, and analyze reports it.
      const char = symChar(node) ?? "";
      html += wrapEmphasis(escapeHtml(char), rPr, ctx);
      state.prev = char;
    } else if (node.localName === "ruby") {
      const part = (name: string): string => {
        const element = wChild(node, name);
        return element ? inlineHtml(element, ctx, { prev: "" }).trim() : "";
      };
      html += `<ruby>${part("rubyBase")}<rt>${part("rt")}</rt></ruby>`;
      state.prev = "";
    } else {
      const id = wAttr(node, "id");
      if (id !== null) html += ctx.footnotes.ref(id);
      state.prev = "";
    }
  }
  return html;
}

/** The inner XHTML of a paragraph: its runs, line breaks and note references. */
export function runsHtml(p: Element, ctx: RunContext): string {
  return healUnderline(inlineHtml(p, ctx, { prev: "" }).trim());
}
