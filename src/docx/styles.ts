import type { Document, Element } from "@xmldom/xmldom";
import { W, isOn, paraStyleId, wAttr, wChild, wToggle } from "./xml.js";

const MAX_DEPTH = 20;

interface Style {
  name: string;
  basedOn: string | null;
  rPr: Element | null;
  pPr: Element | null;
  outlineLvl: string | null;
  tblBorders: Element | null;
}

// styles.xml stores these built-in names in another case than Word shows,
// python-docx translates them, and the ported rules compare the shown form.
const toUiName = (name: string): string =>
  /^(caption|footer|header|heading [1-9])$/.test(name)
    ? name.charAt(0).toUpperCase() + name.slice(1)
    : name;

export class StyleResolver {
  private readonly styles = new Map<string, Style>();
  private defaultParagraphId = "";
  private readonly defaultRPr: Element | null;
  /** Style-chain lookups by what they read, as every run of the book asks the same few. */
  private readonly memo = new Map<string, unknown>();

  constructor(styles: Document | null) {
    const rPrDefault = styles?.getElementsByTagNameNS(W, "rPrDefault")[0] ?? null;
    this.defaultRPr = wChild(rPrDefault, "rPr");
    for (const element of Array.from(styles?.getElementsByTagNameNS(W, "style") ?? [])) {
      const id = wAttr(element, "styleId") ?? "";
      const pPr = wChild(element, "pPr");
      this.styles.set(id, {
        name: toUiName(wAttr(wChild(element, "name"), "val") ?? ""),
        basedOn: wAttr(wChild(element, "basedOn"), "val"),
        rPr: wChild(element, "rPr"),
        pPr,
        outlineLvl: wAttr(wChild(pPr, "outlineLvl"), "val"),
        tblBorders: wChild(wChild(element, "tblPr"), "tblBorders"),
      });
      const isDefault = ["1", "true"].includes(wAttr(element, "default") ?? "");
      if (isDefault && wAttr(element, "type") === "paragraph") this.defaultParagraphId = id;
    }
  }

  nameOf(styleId: string): string {
    return this.paragraphStyle(styleId)?.name ?? "";
  }

  headingLevel(styleId: string): 0 | 1 | 2 | 3 {
    const style = this.paragraphStyle(styleId);
    const named = /^(?:heading|標題)\s*([1-9])$/i.exec(style?.name ?? "");
    const outline = named ? null : this.inherited(style, (s) => s.outlineLvl);
    const level = named ? Number(named[1]) : outline === null ? 0 : Number(outline) + 1;
    return level === 1 || level === 2 || level === 3 ? level : 0;
  }

  /** A run property toggle set by the paragraph style or its ancestors, null when none sets it. */
  flag(styleId: string, prop: string): boolean | null {
    return this.cached(`flag:${styleId}:${prop}`, () =>
      this.inherited(this.paragraphStyle(styleId), (style) => wToggle(style.rPr, prop)),
    );
  }

  /** As `flag`, for a run's character style, which has no default to fall back on. */
  characterFlag(styleId: string, prop: string): boolean | null {
    return this.cached(`characterFlag:${styleId}:${prop}`, () =>
      this.inherited(this.styles.get(styleId), (style) => wToggle(style.rPr, prop)),
    );
  }

  /** A run property toggle of docDefaults. */
  defaultFlag(prop: string): boolean {
    return this.cached(`defaultFlag:${prop}`, () => wToggle(this.defaultRPr, prop) ?? false);
  }

  /** The effective run toggle: run, character style, paragraph style, then docDefaults. */
  toggle(rPr: Element | null, pStyle: string, prop: string): boolean {
    const rStyle = wAttr(wChild(rPr, "rStyle"), "val");
    return (
      wToggle(rPr, prop) ??
      (rStyle === null ? null : this.characterFlag(rStyle, prop)) ??
      this.flag(pStyle, prop) ??
      this.defaultFlag(prop)
    );
  }

  /** The effective w:val of a run property such as w:sz, resolved as `toggle` is. */
  runValue(rPr: Element | null, pStyle: string, prop: string): string | null {
    const rStyle = wAttr(wChild(rPr, "rStyle"), "val");
    const read = (props: Element | null): string | null => wAttr(wChild(props, prop), "val");
    const fromStyle = (style: Style): string | null => read(style.rPr);
    return (
      read(rPr) ??
      (rStyle === null
        ? null
        : this.cached(`characterValue:${rStyle}:${prop}`, () => this.inherited(this.styles.get(rStyle), fromStyle))) ??
      this.cached(`value:${pStyle}:${prop}`, () => this.inherited(this.paragraphStyle(pStyle), fromStyle)) ??
      this.cached(`defaultValue:${prop}`, () => read(this.defaultRPr))
    );
  }

  /** The effective paragraph property element: direct, then the style chain. */
  paragraphProperty(pPr: Element | null, styleId: string, prop: string): Element | null {
    return (
      wChild(pPr, prop) ??
      this.inherited(this.paragraphStyle(styleId), (style) => wChild(style.pPr, prop))
    );
  }

  /** One border of a table style, by the first of its names set there or in the styles it is based on. */
  tableBorder(styleId: string, names: string[]): Element | null {
    return this.inherited(
      this.styles.get(styleId),
      (style) => names.map((name) => wChild(style.tblBorders, name)).find(Boolean) ?? null,
    );
  }

  /** Whether w:pageBreakBefore, the paragraph's own or its style's, is on. */
  pageBreakBefore(p: Element): boolean {
    const element = this.paragraphProperty(wChild(p, "pPr"), paraStyleId(p), "pageBreakBefore");
    return element !== null && isOn(element);
  }

  // A missing or unknown id means the default paragraph style.
  private paragraphStyle(styleId: string): Style | undefined {
    return this.styles.get(styleId) ?? this.styles.get(this.defaultParagraphId);
  }

  private cached<T>(key: string, compute: () => T): T {
    if (this.memo.has(key)) return this.memo.get(key) as T;
    const value = compute();
    this.memo.set(key, value);
    return value;
  }

  private inherited<T>(style: Style | undefined, read: (style: Style) => T | null): T | null {
    for (let depth = 0; style && depth < MAX_DEPTH; depth++) {
      const value = read(style);
      if (value !== null) return value;
      style = style.basedOn === null ? undefined : this.styles.get(style.basedOn);
    }
    return null;
  }
}

export type HeadingKind = 1 | 2 | 3 | 4 | "title" | null;

/** What a paragraph style makes of a paragraph: a heading level, the book title, or null for neither. */
export function styleHeadingKind(styles: StyleResolver, styleId: string): HeadingKind {
  const name = styles.nameOf(styleId);
  if (name === "Title") return "title";
  // Headings below level 3 are not in the outline, but the reference build renders Heading 4.
  if (name === "Heading 4") return 4;
  return styles.headingLevel(styleId) || null;
}
