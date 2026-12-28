import type { Element } from "@xmldom/xmldom";
import { knownFamilyClass } from "../build/runs.js";
import { parseXml } from "../docx/xml.js";
import type { Marks, PrintFont } from "./types.js";
import { propertiesOf } from "./package.js";
import { readColours } from "./colours.js";
import { isSignFont } from "./signs.js";
import { levelOf } from "./weights.js";

type Properties = Map<string, string>;

const BASES_MAX = 20;

const bareName = (name: string): string => name.replace(/^CompositeFont\//, "").replace(/^\$ID\//, "");

/** The styles of paragraphs, characters and objects, each with what it takes from the styles it is based on. */
export class IdmlStyles {
  private readonly own = new Map<string, Properties>();
  private readonly resolved = new Map<string, Properties>();

  /** The font of the Chinese letters of each font made of others, by its name. */
  private readonly composites: ReadonlyMap<string, { family: string; style: string }>;

  /** The colours that print nothing, whatever they are called. */
  private readonly blank: ReadonlySet<string>;

  constructor(xml: string, fonts: string | null = null, colours: string | null = null) {
    const root = parseXml(xml);
    this.blank = new Set(["Swatch/None", "Color/Paper", ...[...readColours(colours ?? "<Graphic/>")].flatMap(([id, rgb]) => (rgb.every((value) => value === 255) ? [id] : []))]);
    this.composites = new Map(fonts === null ? [] : Array.from(parseXml(fonts).getElementsByTagName("CompositeFont")).flatMap((font): [string, { family: string; style: string }][] => {
      // The first of its fonts is that of the letters.
      const [first] = Array.from(font.getElementsByTagName("AppliedFont"));
      const style = font.getElementsByTagName("CompositeFontEntry")[0]?.getAttribute("FontStyle") ?? "";
      return first ? [[bareName(font.getAttribute("Name") ?? ""), { family: first.textContent ?? "", style }]] : [];
    }));
    for (const kind of ["ParagraphStyle", "CharacterStyle", "ObjectStyle"]) {
      for (const style of Array.from(root.getElementsByTagName(kind))) this.own.set(style.getAttribute("Self") ?? "", propertiesOf(style));
    }
  }

  /** Whether what is drawn in it is seen on paper. */
  isSeen(colour: string | undefined): colour is string {
    return !!colour && !this.blank.has(colour);
  }

  /** Whether any style sets its text in a font of signs. */
  get hasSignFont(): boolean {
    return [...this.own.values()].some((properties) => isSignFont(properties.get("AppliedFont")));
  }

  /** The name of a font, or of that of the Chinese letters for one made of others, whose own name is whatever its maker chose. */
  fontOf(name: string): string {
    return this.composites.get(bareName(name))?.family ?? name;
  }

  /** The font of the Chinese letters of a run and how heavy it is, as "300 Family", undefined where its name does not tell. */
  weightOf(whole: Properties): string | undefined {
    const name = whole.get("AppliedFont") ?? "";
    const made = this.composites.get(bareName(name));
    const level = levelOf(made?.style ?? whole.get("FontStyle") ?? "");
    return level === null || !name ? undefined : `${level} ${made?.family ?? name}`;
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


/** A line around letters in their own colour, this thick to their size or more, makes them bold. */
const THICKENED = 0.015;
/** What is drawn in every ink is as black as black is. */
const ALL_INKS = "Color/Registration";
const isThickened = (properties: Properties): boolean => {
  const [fill, stroke] = ["FillColor", "StrokeColor"].map((name) => properties.get(name)?.replace(ALL_INKS, "Color/Black"));
  return !!stroke && fill !== NO_COLOUR && (stroke === fill || stroke === "Text Color") && Number(properties.get("StrokeWeight") ?? 1) >= THICKENED * (sizeOf(properties) ?? SIZE);
};

export const isBold = (properties: Properties): boolean => isThickened(properties) || BOLD.test(properties.get("FontStyle") ?? "") || BOLD_FAMILY.test(properties.get("AppliedFont") ?? "");
/** Also for letters that are leant over, by any way or by that which is for Chinese ones. */
const isItalic = (properties: Properties): boolean => ITALIC.test(properties.get("FontStyle") ?? "") || ["Skew", "ShataiMagnification"].some((name) => Number(properties.get(name) ?? 0) !== 0);

export const sizeOf = (properties: Properties): number | null => Number(properties.get("PointSize")) || null;

const EMPTY: Properties = new Map();

const FANGSONG = /fang[\s_-]*song|[仿倣]\s*宋/i;
/** Japanese families of 明體, whose name only begins as that of 楷體 does. */
const KAISEI = /^kaisei/i;
/** Other families by names that do not tell. */
const OTHERS: [RegExp, PrintFont][] = [[FANGSONG, "f"], [KAISEI, "m"], [/simsun|ryumin|sung/i, "m"], [/ping\s*fang|[蘋苹]方/i, "g"]];
/** The class of a font whose name tells it, null for any other. */
export const knownFont = (name: string): PrintFont | null => OTHERS.find(([pattern]) => pattern.test(name))?.[1] ?? knownFamilyClass(name);
/** Whether a font has a look of its own, which the book cannot show. */
export const isOddFont = (name: string): boolean => !!name && !WEIGHT.test(name) && !knownFont(name);
/** All that some fonts put together by hand are called, which tells of no look. */
const WEIGHT = /^(?:light|regular|medium|(?:semi|demi)?bold|heavy|black)$/i;
/** The class of a font by its name, in Chinese or English. */
export const printFont = (name: string): PrintFont => knownFont(name) ?? "m";

/** What holds for a run, by its paragraph, its own style unless that is none, and itself. */
export const wholeOf = (paragraph: Properties, run: Properties, own: Properties): Properties => new Map([...paragraph, ...(run.get("Name")?.startsWith("$ID/") ? EMPTY : run), ...own]);

/** Whether letters are drawn with neither a fill nor a line, as those that only hold others in their place are. */
export const isUnpainted = (whole: Properties): boolean =>
  whole.get("FillColor") === NO_COLOUR && (whole.get("StrokeColor") ?? NO_COLOUR) === NO_COLOUR && !((whole.get("KentenKind") ?? "None") !== "None" && hasColour(whole, "KentenFillColor"));
const NO_COLOUR = "Swatch/None";
/** Whether something drawn with letters has a colour of its own, as it has theirs otherwise. */
const hasColour = (whole: Properties, name: string): boolean => !["n", "Text Color", NO_COLOUR].includes(whole.get(name) ?? "n");
/** Whether a line is drawn with letters that are not, as where someone is to write. */
export const isLined = (whole: Properties): boolean => (whole.get("Underline") === "true" && hasColour(whole, "UnderlineColor")) || (whole.get("StrikeThru") === "true" && hasColour(whole, "StrikeThroughColor"));

/** The size of text that nothing gives one. */
const SIZE = 12;
/** An underline at least so thick, to the size of its text, is a highlighter when it lies over the letters, and one not even so thick is only a line. */
const HIGHLIGHT = 1 / 3;
const LINE = 1 / 5;

function underlineOf(whole: Properties): Marks["underline"] {
  if (whole.get("Underline") !== "true") return null;
  // InDesign writes a weight or a place it works out by itself as -9999.
  const [weight = 0, offset = 0] = ["UnderlineWeight", "UnderlineOffset"].map((name) => Number(whole.get(name) ?? -9999)).map((value) => (value <= -9999 ? undefined : value));
  const share = weight / (sizeOf(whole) ?? SIZE);
  if (share < LINE || offset >= weight / 2) return "line";
  // The offset goes down from the line the letters stand on, to the middle of the underline.
  return share < HIGHLIGHT ? "unsure" : "highlight";
}

/** How a run is set, by its paragraph's style, its own style and itself. */
export function marksOf(paragraph: Properties, run: Properties, own: Properties, link: string | null, fontOf: (name: string) => string): { marks: Marks; whole: Properties } {
  const whole = wholeOf(paragraph, run, own);
  const font = whole.get("AppliedFont") ?? "";
  const position = whole.get("Position") ?? "";
  const kenten = whole.get("KentenKind") ?? "None";
  return {
    whole,
    marks: {
      bold: isBold(whole),
      italic: isItalic(whole),
      underline: link === null ? underlineOf(whole) : null,
      strike: whole.get("StrikeThru") === "true",
      dots: kenten !== "None",
      position: /Superscript/.test(position) ? "super" : /Subscript/.test(position) ? "sub" : null,
      // A sign is set like the words it stands with.
      font: printFont(fontOf(isSignFont(font) ? (paragraph.get("AppliedFont") ?? "") : font)),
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
/** What a paragraph's style and its own range set. */
export const setOn = (styles: IdmlStyles, range: Element): Properties => new Map([...styles.of(paragraphStyle(range)), ...propertiesOf(range)]);
