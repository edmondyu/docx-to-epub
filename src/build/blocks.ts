import type { Element } from "@xmldom/xmldom";
import type { StyleResolver } from "../docx/styles.js";
import { childElements, paraStyleId, wAttr, wChild } from "../docx/xml.js";
import type { Marker, RunContext } from "../types.js";
import type { ListBuilder } from "./lists.js";
import { guideClasses, parseMarker } from "./markers.js";
import { paragraphText, runsHtml } from "./runs.js";

/** The alignment class of a paragraph, its own or its style's. */
export function paraAlign(p: Element, styles: StyleResolver): "align-center" | "align-right" | null {
  const jc = (wAttr(styles.paragraphProperty(wChild(p, "pPr"), paraStyleId(p), "jc"), "val") ?? "").toLowerCase();
  if (jc === "right" || jc === "end") return "align-right";
  return jc === "center" ? "align-center" : null;
}

/** The box that a frame of a given fill makes: a blue one is a summary. */
export function boxOf(fill: string): "box" | "bluesummary" {
  if (!/^[0-9a-f]{6}$/i.test(fill)) return "box";
  const [r, , b] = [0, 2, 4].map((at) => parseInt(fill.slice(at, at + 2), 16)) as number[];
  return b! >= r! && b! > 0x90 && b! - r! >= 6 ? "bluesummary" : "box";
}

/** The box a bordered paragraph belongs to. */
export function shadingBox(p: Element): "box" | "bluesummary" | null {
  const pPr = wChild(p, "pPr");
  // A fill without a border is not a frame.
  const pBdr = wChild(pPr, "pBdr");
  if (!pBdr) return null;
  const fill = wAttr(wChild(pPr, "shd"), "fill") ?? "";
  // Google Docs writes borders of nil around ordinary paragraphs; those frame nothing unless filled.
  const isDrawn = childElements(pBdr).some((side) => !["nil", "none"].includes(wAttr(side, "val") ?? "nil"));
  if (!isDrawn && !/^(?!f{6}$)[0-9a-f]{6}$/i.test(fill)) return null;
  return boxOf(fill);
}

/**
 * The set-off div open at this point, of which there is at most one.
 * Each method returns the markup it adds.
 */
export class BlockWrapper {
  private cls: string | null = null;
  private byMarker = false;

  constructor(private readonly lists: ListBuilder) {}

  get current(): string | null {
    return this.cls;
  }

  /** Whether the open block came from a marker, so it lasts until its closing marker. */
  get openedByMarker(): boolean {
    return this.byMarker;
  }

  open(cls: string, byMarker = false): string {
    if (this.cls === cls) {
      // A marker for the block that shading or Subtitle opened makes it a marker block.
      this.byMarker ||= byMarker;
      return "";
    }
    const closed = this.close();
    this.cls = cls;
    this.byMarker = byMarker;
    return [closed, `<div class="${cls}">`].filter(Boolean).join("\n");
  }

  /** Ends the open block, and any list, which must not straddle a block's edge. */
  close(): string {
    const lists = this.lists.close();
    if (this.cls === null) return lists;
    this.cls = null;
    this.byMarker = false;
    return [lists, "</div>"].filter(Boolean).join("\n");
  }

  /**
   * Moves to an ordinary paragraph, given its style name and shading box.
   * A block opened by a marker lasts until its closing marker, whatever style or shading is inside it;
   * one opened by style or shading ends with the paragraphs that carry it.
   * Unlike the Python, which keeps a shaded box open to the next heading, swallowing plain text.
   */
  enter(styleName: string, box: string | null): string {
    if (this.byMarker) return "";
    if (styleName === "Subtitle") return this.open("intro");
    if (box) return this.open(box);
    return this.cls === null ? "" : this.close();
  }
}

/**
 * Removes a marker literal from rendered markup, with the wrappers that held nothing else.
 * The marker is matched in the text between tags, as differently formatted runs may split it.
 */
function stripMarker(html: string, marker: RegExp): string {
  const at: number[] = [];
  let text = "";
  for (const { 0: piece, index } of html.matchAll(/<[^>]*>|[^<]+/g)) {
    if (piece.startsWith("<")) continue;
    for (let i = 0; i < piece.length; i++) at.push(index + i);
    text += piece;
  }
  const found = marker.exec(text);
  if (!found) return html;
  const cut = new Set(at.slice(found.index, found.index + found[0].length));
  let out = Array.from({ length: html.length }, (_, i) => (cut.has(i) ? "\0" : html[i])).join("");
  let previous;
  do {
    previous = out;
    out = out.replace(/<(span|u|sup|sub)\b[^>]*>\0+<\/\1>/g, "\0");
  } while (out !== previous);
  return out.replaceAll("\0", "");
}

export interface ParagraphOptions {
  /** The paragraph's trimmed text and its marker, when the caller has read them already. */
  text?: string;
  marker?: Marker | null;
  /** Leaves the class off the <p>, the classes still checked. */
  bare?: boolean;
  /** Sets it as a 圖說, as [cap] does. */
  caption?: boolean;
}

/**
 * An ordinary paragraph, given the class of the block it sits in.
 * Headings, list items and paragraphs that are a block or line marker,
 * other than [gap], are the caller's to handle.
 * Returns "" for a paragraph with no visible text, even one with breaks or note references.
 */
export function paragraphHtml(p: Element, ctx: RunContext, block?: string | null, opts: ParagraphOptions = {}): string {
  const text = opts.text ?? paragraphText(p).trim();
  // Checked before rendering, so a note referenced by a skipped paragraph takes no number.
  if (!text) return "";
  const paragraph = (classes: (string | null)[], inner: string): string => {
    const cls = opts.bare ? "" : classes.filter(Boolean).join(" ");
    return cls ? `<p class="${cls}">${inner}</p>` : `<p>${inner}</p>`;
  };
  const align = paraAlign(p, ctx.styles);
  let inner = runsHtml(p, ctx);
  if (block === "poem") return paragraph(["poem", align], inner);

  // [gap] followed by text is no marker, unlike the Python, which would delete that text.
  const marker = opts.marker === undefined ? parseMarker(text).marker : opts.marker;
  if (marker?.kind === "line" && marker.line === "gap") {
    const classes = guideClasses(marker.classes ?? [], ctx);
    // The numbers of its notes stay, and the mark of a link to it.
    return paragraph(classes.length ? classes : ["height-2em"], `${stripMarker(inner, /\[gap[^\]]*\]/i)}&#160;`);
  }
  if (marker?.kind === "prefix") {
    const classes = guideClasses(marker.classes ?? [], ctx);
    if (marker.prefix !== "u") {
      inner = stripMarker(inner, new RegExp(`\\[${marker.prefix}\\]\\s*`));
    }
    if (marker.classes) inner = stripMarker(inner, /\[u:[^\]]*\]\s*/);
    if (marker.prefix === "cap") return paragraph(["caption", ...classes], inner);
    if (marker.prefix === "tight") return paragraph(["m-bottom-0", align], inner);
    return paragraph([...classes, align], inner);
  }
  if (opts.caption) return paragraph(["caption"], inner);
  if (text.startsWith("#")) return paragraph(["hash"], inner);
  return paragraph([align], inner);
}
