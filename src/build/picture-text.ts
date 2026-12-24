import type { Element } from "@xmldom/xmldom";
import { VML, contentElements, isLineBreak, isNs, isW, leafText } from "../docx/xml.js";
import { isTitle } from "./figures.js";
import { WP, pictureRelId } from "./images.js";

const CAPTION_MAX_CHARS = 100;
const EMU_PER_CM = 360_000;
/** The units of a VML shape's size, in centimetres; a bare number is in pixels. */
const CM_PER_UNIT: Record<string, number> = { pt: 2.54 / 72, in: 2.54, cm: 1, mm: 0.1, pc: 2.54 / 6, px: 2.54 / 96, "": 2.54 / 96 };
/** A picture narrower than this may be a sign within a sentence, which has no caption. */
const MIN_CAPTIONED_CM = 2;
const ADDRESS = /(?:https?:\/\/|www\.)[!-~]+/gi;

/** Where a picture stands in its paragraph: before or after the text, or at the n-th of its line breaks. */
export type PicturePlace = "before" | "after" | number;

export interface PictureText {
  /** One for each of the paragraph's pictures. */
  places: PicturePlace[];
  /** Which ends of the text have a picture in the manuscript, one moved out of a sentence aside. */
  beside: { start: boolean; end: boolean };
  /** Whether the text reads as the caption of the pictures before it. */
  isCaption: boolean;
  /** Whether Word may show the pictures elsewhere than they are output, for the author to check. */
  isUnsure: boolean;
  /** Whether a small picture was moved out of a sentence, which may lack a word without it. */
  movesSign: boolean;
}

/** The wp:inline or wp:anchor of a picture, or its VML shape. */
function holderOf(picture: Element): Element | null {
  for (let node = picture.parentNode as Element | null; node; node = node.parentNode as Element | null) {
    if (isNs(node, WP, "inline") || isNs(node, WP, "anchor") || (node.namespaceURI === VML && node.localName !== "group")) return node;
  }
  return null;
}

/** A floating picture stands where its anchor says, not where the text has it. */
const isFloating = (holder: Element | null): boolean =>
  holder !== null && (isNs(holder, WP, "anchor") || /position:\s*absolute/i.test(holder.getAttribute("style") ?? ""));

/** The width Word shows a picture at, NaN when it is not given. */
function widthInCm(holder: Element | null): number {
  if (holder?.namespaceURI === VML) {
    const [, width, unit] = /(?:^|;)\s*width:\s*([\d.]+)\s*([a-z]*)/i.exec(holder.getAttribute("style") ?? "") ?? [];
    return Number(width) * (CM_PER_UNIT[unit?.toLowerCase() ?? ""] ?? NaN);
  }
  const extent = holder && Array.from(holder.childNodes).find((child) => isNs(child, WP, "extent"));
  return Number((extent as Element | undefined)?.getAttribute("cx") ?? NaN) / EMU_PER_CM;
}

const isSmall = (holder: Element | null): boolean => widthInCm(holder) < MIN_CAPTIONED_CM;

/** Places the pictures of a paragraph that also has `text`, without parting a sentence. */
export function pictureText(p: Element, text: string): PictureText {
  const tokens: ("text" | "break" | "picture")[] = [];
  const holders: (Element | null)[] = [];
  for (const element of contentElements(p)) {
    if (pictureRelId(element)) {
      tokens.push("picture");
      holders.push(holderOf(element));
    } else if (isLineBreak(element)) tokens.push("break");
    else if (!isW(element, "tab") && leafText(element)?.trim()) tokens.push("text");
  }
  const first = tokens.indexOf("text");
  const last = tokens.lastIndexOf("text");
  let isBetween = false;
  let movesSign = false;
  let picture = -1;
  const places = tokens.flatMap((token, at): PicturePlace[] => {
    if (token !== "picture") return [];
    picture += 1;
    if (at < first) return ["before"];
    if (at > last) return ["after"];
    // Pictures side by side share the break before or after them.
    let start = at;
    let end = at;
    while (tokens[start] === "picture") start -= 1;
    while (tokens[end] === "picture") end += 1;
    const split = tokens[start] === "break" ? start : tokens[end] === "break" ? end : -1;
    if (split >= 0) return [tokens.slice(0, split).filter((one) => one === "break").length];
    if (isSmall(holders[picture]!) && !isFloating(holders[picture]!)) movesSign = true;
    else isBetween = true;
    return ["after"];
  });
  const floats = holders.some(isFloating);
  const leads = places.every((place) => place === "before");
  const own = text.replace(ADDRESS, "").trim();
  const isCaption =
    leads && !floats && !holders.every(isSmall) && !isTitle(text) &&
    /[\p{L}\p{N}]/u.test(own) && Array.from(own).length <= CAPTION_MAX_CHARS;
  const beside = { start: tokens.slice(0, Math.max(first, 0)).includes("picture"), end: tokens.slice(last + 1).includes("picture") };
  return { places, beside, isCaption, isUnsure: floats || isBetween || (places.includes("before") && !isCaption), movesSign };
}

const LINE_BREAK = "<br/>";

/** Whether every element that opens in a piece of markup closes in it. */
function isWhole(html: string): boolean {
  const open: string[] = [];
  for (const [, slash, name, empty] of html.matchAll(/<(\/?)([a-z][\w:-]*)[^>]*?(\/?)>/gi)) {
    if (slash ? open.pop() !== name : !empty && !open.push(name!)) return false;
  }
  return !open.length;
}

/**
 * Cuts a rendered paragraph at some of its line breaks, given by number, or null where that would cut a link or ruby.
 * `beside` says which ends of the paragraph have a picture, whose own line break goes.
 */
export function cutAtBreaks(html: string, breaks: number[], beside: PictureText["beside"]): string[] | null {
  const [, open, inner] = /^(<p\b[^>]*>)(.*)<\/p>$/s.exec(html) ?? [];
  if (open === undefined) return null;
  const lines = inner!.split(LINE_BREAK);
  const cuts = [...breaks.map((n) => n + 1), lines.length];
  if (cuts.some((cut) => cut > lines.length)) return null;
  const pieces = cuts.map((cut, i) => lines.slice(i ? cuts[i - 1] : 0, cut).join(LINE_BREAK));
  if (!pieces.every(isWhole)) return null;
  // The breaks beside a picture only kept it on a line of its own.
  return pieces.map((piece, i) => {
    let text = piece;
    if (i || beside.start) text = text.replace(/^(?:\s*<br\/>)+/, "");
    if (i < breaks.length || beside.end) text = text.replace(/(?:<br\/>\s*)+$/, "");
    return `${open}${text}</p>`;
  });
}
