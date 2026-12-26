import { lettersOf } from "../text/letters.js";
import type { PdfPictures } from "./pdf.js";

/** How many letters each glyph stands for, as a book says the same few thousand over and over. */
const counts = new Map<string, number>();
function lettersIn(glyph: string): number {
  const known = counts.get(glyph) ?? lettersOf(glyph).length;
  counts.set(glyph, known);
  return known;
}

/** What pdf.js's `getOperatorList` resolves with. */
export interface OperatorList {
  fnArray: number[];
  argsArray: unknown[];
}

type Matrix = [a: number, b: number, c: number, d: number, e: number, f: number];

const times = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [
  a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f,
];

function boxOf([a, b, c, d, e, f]: Matrix, [x0, y0, x1, y1]: number[]): number[] {
  const corners = [[x0!, y0!], [x1!, y0!], [x0!, y1!], [x1!, y1!]].map(([x, y]) => [a * x! + c * y! + e, b * x! + d * y! + f]);
  const [xs, ys] = [corners.map(([x]) => x!), corners.map(([, y]) => y!)];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** How many numbers follow each step of a path: a move, a line, two kinds of curve, and its close. */
const STEP_LENGTHS = [2, 2, 6, 4, 0];
const ALIGNED = 0.1;

/** How many outlines a path has, each begun by a move. */
function partsOf(path: ArrayLike<number>): number {
  let count = 0;
  for (let i = 0; i < path.length; i += (STEP_LENGTHS[path[i]!] ?? path.length) + 1) if (path[i] === 0) count += 1;
  return count;
}

/** Whether a path has a curve or a slanted line, unlike the lines and fills of a table. */
function isDrawing(path: ArrayLike<number>): boolean {
  let [x, y] = [0, 0];
  let start = [0, 0];
  const isSlanted = (toX: number, toY: number): boolean => Math.abs(toX - x) > ALIGNED && Math.abs(toY - y) > ALIGNED;
  for (let i = 0; i < path.length; ) {
    const step = path[i]!;
    const length = STEP_LENGTHS[step];
    if (length === undefined || step === 2 || step === 3) return true;
    if (length) {
      const [nx, ny] = [path[i + 1]!, path[i + 2]!];
      if (step === 0) start = [nx, ny];
      else if (isSlanted(nx, ny)) return true;
      [x, y] = [nx, ny];
    } else {
      const [sx, sy] = start as [number, number];
      if (isSlanted(sx, sy)) return true;
      [x, y] = [sx, sy];
    }
    i += length + 1;
  }
  return false;
}

const UNIT = [0, 0, 1, 1];

interface Look {
  fill: boolean;
  stroke: boolean;
  /** Whether text is filled, outlined, both or neither, as the PDF numbers them. */
  mode: number;
  /** The settings by which what is drawn lets what is under it show, and whether its group does. */
  faint: { ca: boolean; BM: boolean; SMask: boolean };
  isInFaint: boolean;
}

const FILLS = new Set([0, 2]);
const STROKES = new Set([1, 2]);

const PLAIN = { ca: false, BM: false, SMask: false };

/** What of the settings lets what is under show after a change, which leaves those it does not name. */
function faintAfter(settings: [string, unknown][] | undefined, was: Look["faint"]): Look["faint"] {
  const own = new Map(settings);
  return {
    ca: own.has("ca") ? own.get("ca") !== 1 : was.ca,
    BM: own.has("BM") ? own.get("BM") !== "source-over" : was.BM,
    SMask: own.has("SMask") ? !!own.get("SMask") : was.SMask,
  };
}
const isFaint = ({ faint, isInFaint }: Look): boolean => isInFaint || faint.ca || faint.BM || faint.SMask;

const OPENS = new Set(["save", "beginGroup", "paintFormXObjectBegin"]);
const CLOSES = new Set(["restore", "endGroup", "paintFormXObjectEnd"]);
const namesOf = (OPS: Record<string, number>): Map<number, string> => new Map(Object.entries(OPS).map(([name, op]) => [op, name]));
const PAINTS = /^(paintI|paintSolid|constructPath|shadingFill)/;

/**
 * The steps of a page that show through its letters alone, by their place in pdf.js's operator list. Print is flattened so where text lies over
 * a picture that lets some show: what looks like the letter is an image. `PdfSource.renderWithout` is to leave them out with the text, by the steps it draws, which `getOperatorList` has in another count.
 */
export function throughLetters({ fnArray, argsArray }: OperatorList, OPS: Record<string, number>): Set<number> {
  const names = namesOf(OPS);
  const out = new Set<number>();
  /** Whether letters are taken for a clip, whether any were since the text began, and whether what is drawn now shows through them. */
  let state = { clips: false, isThrough: false };
  let hasLetters = false;
  const saved: (typeof state)[] = [];
  fnArray.forEach((op, i) => {
    const name = names.get(op) ?? "";
    if (OPENS.has(name)) saved.push(state);
    else if (CLOSES.has(name)) state = saved.pop() ?? state;
    else if (name === "beginText") hasLetters = false;
    else if (name === "setTextRenderingMode") state = { ...state, clips: ((argsArray[i] as unknown[])[0] as number) >= 4 };
    else if (name === "showText") hasLetters ||= state.clips;
    else if (name === "endText") state = { ...state, isThrough: state.isThrough || hasLetters };
    // A path that clips what follows has to stay.
    else if (state.isThrough && PAINTS.test(name) && names.get((argsArray[i] as unknown[] | null)?.[0] as number) !== "endPath" && !/^(eo)?clip$/i.test(names.get(fnArray[i - 1]!) ?? "")) out.add(i);
  });
  return out;
}

/** The pictures on a page, for `PdfSource.pictures`, from its pdf.js operator list and the `OPS` that name its operators. */
export function pdfPictures(list: OperatorList, OPS: Record<string, number>): PdfPictures {
  const { fnArray, argsArray } = list;
  const ofLetters = throughLetters(list, OPS);
  const names = namesOf(OPS);
  const images: number[][] = [];
  const wholes: number[][] = [];
  const hides: number[] = [];
  let letters = 0;
  const drawings: number[][] = [];
  const parts: number[] = [];
  const rules: number[][] = [];
  const sizes: (number[] | null)[] = [];
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  /** What shows is within this box, which the next path makes smaller when `isClipping`. */
  let clip = [-Infinity, -Infinity, Infinity, Infinity];
  let isClipping = false;
  const isSeen = ([x0, y0, x1, y1]: number[]): boolean => clip[2]! >= clip[0]! && clip[3]! >= clip[1]! && x1! >= clip[0]! && x0! <= clip[2]! && y1! >= clip[1]! && y0! <= clip[3]!;
  /** What shows of a box. */
  const shownOf = ([x0, y0, x1, y1]: number[]): number[] => [Math.max(clip[0]!, x0!), Math.max(clip[1]!, y0!), Math.min(clip[2]!, x1!), Math.min(clip[3]!, y1!)];
  /** Whether text is filled or outlined with a pattern. */
  let look: Look = { fill: false, stroke: false, mode: 0, faint: PLAIN, isInFaint: false };
  const saved: { matrix: Matrix; clip: number[]; look: Look }[] = [];
  /** Of the groups that are open, whether each is of a mask. */
  const masks: boolean[] = [];
  let [hasDrawnText, hasDrawnMask] = [false, false];
  const open = (): void => {
    saved.push({ matrix, clip, look });
  };
  fnArray.forEach((op, i) => {
    const args = (argsArray[i] ?? []) as unknown[];
    const image = (own?: Matrix, size: number[] | null = null): void => {
      const box = boxOf(own ? times(matrix, own) : matrix, UNIT);
      if (ofLetters.has(i) || !isSeen(box)) return;
      images.push(shownOf(box));
      wholes.push(box);
      sizes.push(size);
      hides.push(isFaint(look) || !!names.get(op)?.startsWith("paintImageMask") ? 0 : letters);
    };
    const each = (positions: ArrayLike<number>, [a, b, c, d]: number[]): void => {
      for (let at = 0; at + 1 < positions.length; at += 2) image([a!, b!, c!, d!, positions[at]!, positions[at + 1]!]);
    };
    switch (names.get(op)) {
      case "save": open(); break;
      case "endGroup": case "restore": case "paintFormXObjectEnd":
        if (names.get(op) === "endGroup") masks.pop();
        ({ matrix, clip, look } = saved.pop() ?? { matrix, clip, look });
        break;
      case "setTextRenderingMode": look = { ...look, mode: (args[0] as number) & 3 }; break;
      case "setFillColorN": look = { ...look, fill: true }; break;
      case "setStrokeColorN": look = { ...look, stroke: true }; break;
      case "setFillRGBColor": case "setFillTransparent": look = { ...look, fill: false }; break;
      case "setStrokeRGBColor": case "setStrokeTransparent": look = { ...look, stroke: false }; break;
      case "showText":
        hasDrawnText ||= (look.fill && FILLS.has(look.mode)) || (look.stroke && STROKES.has(look.mode)) || masks.includes(true);
        hasDrawnMask ||= masks.includes(true);
        for (const glyph of (args[0] ?? []) as ({ unicode?: string } | number)[]) if (typeof glyph === "object") letters += lettersIn(glyph.unicode ?? "");
        break;
      case "setGState": look = { ...look, faint: faintAfter(args[0] as [string, unknown][], look.faint) }; break;
      case "transform": matrix = times(matrix, args as unknown as Matrix); break;
      case "paintFormXObjectBegin":
        open();
        if (args[0]) matrix = times(matrix, Array.from(args[0] as ArrayLike<number>) as Matrix);
        if (args[1]) clip = shownOf(boxOf(matrix, Array.from(args[1] as ArrayLike<number>)));
        break;
      case "beginGroup": {
        open();
        const { matrix: own, smask } = (args[0] ?? {}) as { matrix?: ArrayLike<number> | null; smask?: unknown };
        masks.push(!!smask);
        // Within it what is drawn is told of apart from how it lies on the page.
        look = { ...look, faint: PLAIN, isInFaint: isFaint(look) || !!smask };
        if (own) matrix = times(matrix, Array.from(own) as Matrix);
        break;
      }
      case "paintImageXObject": image(undefined, args.slice(1, 3) as number[]); break;
      case "paintInlineImageXObject": case "paintImageMaskXObject": image(); break;
      case "paintImageXObjectRepeat": each(args[3] as ArrayLike<number>, [args[1] as number, 0, 0, args[2] as number]); break;
      case "paintImageMaskXObjectRepeat": each(args[5] as ArrayLike<number>, args.slice(1, 5).map((value) => (value as number) || 0)); break;
      case "paintInlineImageXObjectGroup": for (const one of args[1] as { transform: Matrix }[]) image(one.transform); break;
      case "paintImageMaskXObjectGroup": for (const one of args[0] as { transform: Matrix }[]) image(one.transform); break;
      case "clip": case "eoClip": isClipping = true; break;
      case "constructPath": {
        const [painted, data, bounds] = args as [number, [ArrayLike<number> | null], ArrayLike<number> | null];
        const path = data?.[0];
        if (names.get(painted) !== "endPath") hasDrawnMask ||= masks.includes(true);
        const box = bounds && boxOf(matrix, Array.from(bounds));
        const shown = box && isSeen(box) ? shownOf(box) : null;
        if (isClipping && box) clip = shownOf(box);
        isClipping = false;
        // A path that ends unpainted only clips.
        if (names.get(painted) === "endPath" || !shown || !path?.length || ofLetters.has(i)) break;
        if (isDrawing(path)) {
          drawings.push(shown);
          parts.push(partsOf(path));
        } else rules.push(shown);
        break;
      }
    }
  });
  return { images, wholes, sizes, hides, letters, drawings, parts, rules, ...(hasDrawnText && { hasDrawnText }), ...(hasDrawnMask && { hasDrawnMask }) };
}
