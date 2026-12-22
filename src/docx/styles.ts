import type { Document, Element } from "@xmldom/xmldom";
import { W, wAttr, wChild, wToggle } from "./xml.js";

const MAX_DEPTH = 20;

interface Style {
  name: string;
  basedOn: string | null;
  rPr: Element | null;
  outlineLvl: string | null;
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

  constructor(styles: Document | null) {
    for (const element of Array.from(styles?.getElementsByTagNameNS(W, "style") ?? [])) {
      const id = wAttr(element, "styleId") ?? "";
      this.styles.set(id, {
        name: toUiName(wAttr(wChild(element, "name"), "val") ?? ""),
        basedOn: wAttr(wChild(element, "basedOn"), "val"),
        rPr: wChild(element, "rPr"),
        outlineLvl: wAttr(wChild(wChild(element, "pPr"), "outlineLvl"), "val"),
      });
      const isDefault = ["1", "true"].includes(wAttr(element, "default") ?? "");
      if (isDefault && wAttr(element, "type") === "paragraph") this.defaultParagraphId = id;
    }
  }

  /** The style name; an unknown id means the default paragraph style. */
  nameOf(styleId: string): string {
    return (this.styles.get(styleId) ?? this.styles.get(this.defaultParagraphId))?.name ?? "";
  }

  headingLevel(styleId: string): 0 | 1 | 2 | 3 {
    const named = /^(?:heading|標題)\s*([1-9])$/i.exec(this.styles.get(styleId)?.name ?? "");
    const outline = named ? null : this.inherited(styleId, (style) => style.outlineLvl);
    const level = named ? Number(named[1]) : outline === null ? 0 : Number(outline) + 1;
    return level === 1 || level === 2 || level === 3 ? level : 0;
  }

  /** A run property toggle set by the style or its ancestors, null when none sets it. */
  flag(styleId: string, prop: string): boolean | null {
    return this.inherited(styleId, (style) => wToggle(style.rPr, prop));
  }

  private inherited<T>(styleId: string, read: (style: Style) => T | null): T | null {
    let style = this.styles.get(styleId);
    for (let depth = 0; style && depth < MAX_DEPTH; depth++) {
      const value = read(style);
      if (value !== null) return value;
      style = style.basedOn === null ? undefined : this.styles.get(style.basedOn);
    }
    return null;
  }
}
