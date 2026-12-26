import { PRIVATE, isSignFont, signOf } from "./signs.js";

/** What print draws before a paragraph on its own, which the text of the file does not have. */
export interface ListMark {
  kind: "bullet" | "number";
  /** The sign of a bullet; of a number, how it is written, as `^#.^t`. */
  text: string;
  /** How a number counts, as `1, 2, 3, 4...`. */
  format: string;
  /** From 1. */
  level: number;
  startAt: number;
  /** Whether it goes on from the number before. */
  isContinued: boolean;
  /** The list it counts in. */
  list: string;
}

/** How a paragraph is set, in points; `left` is where its lines begin, whichever way they run. */
export interface ParaLook {
  left: number;
  right: number;
  /** How much further in its first line begins, less than 0 where the others do. */
  first: number;
  before: number;
  after: number;
  /** The lines drawn beside it. */
  rules: { left: boolean; right: boolean; above: boolean; below: boolean };
  isShaded: boolean;
  colour: string;
  mark: ListMark | null;
}

type Properties = Map<string, string>;

const lengthOf = (properties: Properties, name: string): number => {
  const value = Number(properties.get(name));
  return Number.isFinite(value) ? value : 0;
};

/** What stands for a bullet when its font has no such letter, or the file does not say. */
const BULLET = "•";
/** Fonts that have signs for letters, whichever those are. */
const DINGBATS = /wingdings|webdings|dingbats|^symbol/i;

function markOf(properties: Properties): ListMark | null {
  const type = properties.get("BulletsAndNumberingListType");
  if (type !== "BulletList" && type !== "NumberedList") return null;
  const isBullet = type === "BulletList";
  const code = Number(properties.get("BulletCharacterValue"));
  const isLetter = (properties.get("BulletCharacterType") ?? "").startsWith("Unicode") && code > 32 && code <= 0x10ffff;
  const font = properties.get("BulletsFont") ?? "";
  const isUnknown = code <= 0xff && DINGBATS.test(font) && !isSignFont(font);
  const sign = isLetter && !isUnknown ? signOf(String.fromCodePoint(code), font).replace(PRIVATE, "") : "";
  return {
    kind: isBullet ? "bullet" : "number",
    text: isBullet ? sign || BULLET : (properties.get("NumberingExpression") ?? "^#.^t"),
    format: properties.get("NumberingFormat") ?? "1, 2, 3, 4...",
    level: Math.max(1, lengthOf(properties, "NumberingLevel")),
    startAt: properties.has("NumberingStartAt") ? lengthOf(properties, "NumberingStartAt") : 1,
    isContinued: properties.get("NumberingContinue") !== "false",
    list: properties.get("AppliedNumberingList") ?? "",
  };
}

export function lookOf(properties: Properties): ParaLook {
  const isOn = (name: string): boolean => properties.get(name) === "true";
  const isDrawn = (side: string): boolean => isOn("ParagraphBorderOn") && lengthOf(properties, `ParagraphBorder${side}LineWeight`) > 0;
  return {
    left: lengthOf(properties, "LeftIndent"),
    right: lengthOf(properties, "RightIndent"),
    first: lengthOf(properties, "FirstLineIndent"),
    before: lengthOf(properties, "SpaceBefore"),
    after: lengthOf(properties, "SpaceAfter"),
    rules: { left: isDrawn("Left"), right: isDrawn("Right"), above: isOn("RuleAbove") || isDrawn("Top"), below: isOn("RuleBelow") || isDrawn("Bottom") },
    isShaded: isOn("ParagraphShadingOn"),
    colour: properties.get("FillColor") ?? "",
    mark: markOf(properties),
  };
}

export const PLAIN_LOOK: ParaLook = lookOf(new Map());
