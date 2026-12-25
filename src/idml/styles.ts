import type { Element } from "@xmldom/xmldom";
import { familyClass } from "../build/runs.js";
import { parseXml } from "../docx/xml.js";
import type { Marks } from "./types.js";
import { propertiesOf } from "./package.js";

type Properties = Map<string, string>;

const BASES_MAX = 20;

/** The styles of paragraphs, characters and objects, each with what it takes from the styles it is based on. */
export class IdmlStyles {
  private readonly own = new Map<string, Properties>();
  private readonly resolved = new Map<string, Properties>();

  constructor(xml: string) {
    const root = parseXml(xml);
    for (const kind of ["ParagraphStyle", "CharacterStyle", "ObjectStyle"]) {
      for (const style of Array.from(root.getElementsByTagName(kind))) this.own.set(style.getAttribute("Self") ?? "", propertiesOf(style));
    }
  }

  /** What a style sets, by its Self. */
  of(id: string): Properties {
    const known = this.resolved.get(id);
    if (known) return known;
    const chain: Properties[] = [];
    let at = id;
    while (this.own.has(at) && chain.length < BASES_MAX) {
      const own = this.own.get(at)!;
      chain.unshift(own);
      const base = own.get("BasedOn") ?? "";
      at = base.includes("/") && !base.startsWith("$ID/") ? base : `${id.split("/")[0]}/${base}`;
    }
    const found = new Map(chain.flatMap((properties) => [...properties]));
    this.resolved.set(id, found);
    return found;
  }

  /** The name as InDesign shows it, without the folders it is in. */
  nameOf(id: string): string {
    const name = this.own.get(id)?.get("Name") ?? id.split("/").at(-1) ?? "";
    return name.startsWith("$ID/") ? "" : name.split(/(?<!\\):/).at(-1)!.replaceAll("\\:", ":");
  }
}

const BOLD = /bold|heavy|black|demi|^(?:[BHEU]|EB|DB|SB|UB|W[6-9])$/i;
const ITALIC = /italic|oblique/i;

/** Some families have a font of its own for bold. */
const BOLD_FAMILY = /bold|heavy|black/i;

/** The signs of fonts that have pictures for letters, by the code each has there. Only those seen in print, as the others would be guesses. */
const SIGNS: Record<string, Record<string, string>> = { "Wingdings 3": { "\uf07d": "\u25bc" } };
/** A letter that means something in its own font only. */
export const PRIVATE = /[\ue000-\uf8ff]/g;
export const withSigns = (text: string, properties: Properties): string => {
  const signs = SIGNS[properties.get("AppliedFont") ?? ""];
  return signs ? text.replace(PRIVATE, (one) => signs[one] ?? one) : text;
};

export const isBold = (properties: Properties): boolean => BOLD.test(properties.get("FontStyle") ?? "") || BOLD_FAMILY.test(properties.get("AppliedFont") ?? "");
const isItalic = (properties: Properties): boolean => ITALIC.test(properties.get("FontStyle") ?? "") || Number(properties.get("Skew") ?? 0) !== 0;

export const sizeOf = (properties: Properties): number | null => Number(properties.get("PointSize")) || null;

const EMPTY: Properties = new Map();

/** How a run is set, by its paragraph's style, its own style and itself. */
export function marksOf(paragraph: Properties, run: Properties, own: Properties, link: string | null): { marks: Marks; whole: Properties } {
  const whole = new Map([...paragraph, ...(run.get("Name")?.startsWith("$ID/") ? EMPTY : run), ...own]);
  const position = whole.get("Position") ?? "";
  const kenten = whole.get("KentenKind") ?? "None";
  return {
    whole,
    marks: {
      bold: isBold(whole),
      italic: isItalic(whole),
      underline: whole.get("Underline") === "true" && link === null,
      strike: whole.get("StrikeThru") === "true",
      dots: kenten !== "None",
      position: /Superscript/.test(position) ? "super" : /Subscript/.test(position) ? "sub" : null,
      font: familyClass(whole.get("AppliedFont") ?? ""),
      ruby: whole.get("RubyFlag") === "true" ? whole.get("RubyString") || null : null,
      link,
    },
  };
}

const ALIGNS: Record<string, "align-center" | "align-right"> = {
  CenterAlign: "align-center",
  CenterJustified: "align-center",
  RightAlign: "align-right",
  RightJustified: "align-right",
};

export const alignOf = (properties: Properties): "align-center" | "align-right" | null => ALIGNS[properties.get("Justification") ?? ""] ?? null;

/** Whether a paragraph or the break before it moves on to a new page. */
export const opensPage = (value: string | undefined): boolean => /^Next(?:Odd|Even)?Page$/.test(value ?? "");

export const paragraphStyle = (range: Element): string => range.getAttribute("AppliedParagraphStyle") ?? "";
