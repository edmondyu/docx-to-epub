import type { Element } from "@xmldom/xmldom";
import { childElements, parseXml } from "../docx/xml.js";
import { child, childrenOf, propertiesOf, type IdmlPackage } from "./package.js";
import type { IdmlStyles } from "./styles.js";
import type { Box, DrawnShape, Graphic, LayoutPage, TextFrame } from "./types.js";

export type Matrix = [a: number, b: number, c: number, d: number, e: number, f: number];

export const SAME: Matrix = [1, 0, 0, 1, 0, 0];

/** `inner` first, then `outer`. */
const times = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [
  a * g + b * i, a * h + b * j, c * g + d * i, c * h + d * j, e * g + f * i + k, e * h + f * j + l,
];

const matrixOf = (element: Element): Matrix => {
  const values = (element.getAttribute("ItemTransform") ?? "").split(" ").map(Number);
  return values.length === 6 && values.every(Number.isFinite) ? (values as Matrix) : SAME;
};

function boxAround(points: [number, number][], [a, b, c, d, e, f]: Matrix): Box {
  const xs = points.map(([x, y]) => a * x + c * y + e);
  const ys = points.map(([x, y]) => b * x + d * y + f);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

const geometryOf = (item: Element): Element | undefined => {
  const own = child(item, "Properties");
  return (own && child(own, "PathGeometry")) ?? undefined;
};
const cornersIn = (path: Element | undefined): [number, number][] =>
  Array.from(path?.getElementsByTagName("PathPointType") ?? [], (point) => {
    const [x = 0, y = 0] = (point.getAttribute("Anchor") ?? "").split(" ").map(Number);
    return [x, y];
  });

/** The corners of a shape's own outline, not of what is inside it. */
const outline = (shape: Element): [number, number][] => cornersIn(geometryOf(shape));

/** Each outline that an item and those within it are drawn with, as they stand in the item's own place. */
export function outlinesOf(item: Element, outer: Matrix = SAME): { item: Element; points: [number, number][] }[] {
  const matrix = matrixWithin(item, outer);
  const own = item.localName === "Group" ? [] : Array.from(geometryOf(item)?.getElementsByTagName("GeometryPathType") ?? [], (path) => ({
    item,
    points: cornersIn(path).map((point): [number, number] => {
      const { x0, y0 } = boxAround([point], matrix);
      return [x0, y0];
    }),
  }));
  return [...own, ...childElements(item).filter(isItem).flatMap((inner) => outlinesOf(inner, matrix))];
}

/** What is within an item is set by its own matrix and by those around it. */
export const matrixWithin = (item: Element, outer: Matrix): Matrix => times(matrixOf(item), outer);

/** How far, in degrees, a quarter turn may be off. */
const TURN_OFF = 3;

/** Which way what is placed in an item was turned by a quarter, whoever turned it; none when it lies as in its file. */
function turnWithin(item: Element, matrix: Matrix): Graphic["turn"] {
  const own = childElements(item).find((one) => one.hasAttribute("ItemTransform") && !isItem(one));
  if (!own) return undefined;
  const [a, b] = times(matrixOf(own), matrix);
  const angle = (Math.atan2(b, a) * 180) / Math.PI;
  return Math.abs(Math.abs(angle) - 90) > TURN_OFF ? undefined : angle > 0 ? "right" : "left";
}

/** How wide and high an item is, in points. */
export function sizeOfItem(item: Element, outer: Matrix = SAME): { width: number; height: number } {
  const points = outline(item);
  const { x0, y0, x1, y1 } = boxAround(points.length ? points : [[0, 0]], matrixWithin(item, outer));
  return { width: x1 - x0, height: y1 - y0 };
}

/** What tells one drawn shape from another: its size and how many corners it has. */
export function shapeOf(item: Element): { width: number; height: number; corners: number } {
  const { width, height } = sizeOfItem(item);
  return { width: Math.round(width), height: Math.round(height), corners: outline(item).length };
}

export const FRAMES: ReadonlySet<string> = new Set(["TextFrame", "EndnoteTextFrame"]);
const SHAPES = new Set(["Rectangle", "Oval", "Polygon", "GraphicLine", "Button", "MultiStateObject"]);
const PLACED = new Set(["Image", "PDF", "EPS", "ImportedPage", "WMF", "PICT", "SVG"]);

export const isItem = (element: Element): boolean => FRAMES.has(element.localName!) || SHAPES.has(element.localName!) || element.localName === "Group";

/** What tells the file a shape shows from others: two folders may each have one of the same name, which are as a rule not as large. */
export function sourceOf(shape: Element): string {
  const link = childElements(shape).filter(({ localName }) => PLACED.has(localName!)).map((placed) => child(placed, "Link"))[0];
  return `${placedFile(shape) ?? ""}|${link?.getAttribute("LinkResourceSize") || (link?.getAttribute("LinkResourceURI") ?? "")}`;
}

/** The name of the file a shape shows, null when none was placed in it. */
export function placedFile(shape: Element): string | null {
  const placed = childElements(shape).find(({ localName }) => PLACED.has(localName!));
  if (!placed) return null;
  const uri = child(placed, "Link")?.getAttribute("LinkResourceURI") ?? "";
  const name = uri.split("/").at(-1) ?? "";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

export interface Layout {
  pages: LayoutPage[];
  /** In the order of the pages, each story's in the order its text runs through them. */
  frames: TextFrame[];
  graphics: Graphic[];
  shapes: DrawnShape[];
  /** The stories of frames that no page prints, and why. */
  unprinted: Map<string, "hidden" | "pasteboard" | "master">;
  hiddenLayers: Set<string>;
  isRightToLeft: boolean;
}

/** What an item is set as, and the colour it draws of itself, as its ground or the line around it. */
export function drawnAs(item: Element, styles: IdmlStyles): { set: ReturnType<typeof propertiesOf>; fill?: string; colour?: string } {
  const set = new Map([...styles.of(item.getAttribute("AppliedObjectStyle") ?? ""), ...propertiesOf(item)]);
  // None of a colour is white.
  const fill = Number(set.get("FillTint") ?? -1) === 0 ? "Color/Paper" : set.get("FillColor");
  return { set, fill, colour: [fill, Number(set.get("StrokeWeight")) > 0 ? set.get("StrokeColor") : undefined].find((one) => styles.isSeen(one)) };
}

export const areaOf = ({ x0, y0, x1, y1 }: Box): number => Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
/** The same with across and down the other way round. */
export const turned = ({ x0, y0, x1, y1 }: Box): Box => ({ x0: y0, y0: x0, x1: y1, y1: x1 });
/** What two boxes share, which is no box when they are apart. */
export const clipped = (a: Box, b: Box): Box => ({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
export const overlap = (a: Box, b: Box): number => areaOf(clipped(a, b));
/** How alike two boxes are, from 0 to 1. */
export const likeness = (a: Box, b: Box): number => overlap(a, b) / (areaOf(a) + areaOf(b) - overlap(a, b) || 1);
export const around = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
export const shifted = ({ x0, y0, x1, y1 }: Box, across: number, down: number): Box => ({ x0: x0 + across, y0: y0 + down, x1: x1 + across, y1: y1 + down });
export const grown = ({ x0, y0, x1, y1 }: Box, by: number): Box => ({ x0: x0 - by, y0: y0 - by, x1: x1 + by, y1: y1 + by });
/** Whether all of a box is in another. */
export const isWithin = (one: Box, whole: Box): boolean => one.x0 >= whole.x0 && one.x1 <= whole.x1 && one.y0 >= whole.y0 && one.y1 <= whole.y1;
/** Whether two boxes, or lines, which have no area to share, are no further apart than this. */
export const isBeside = (a: Box, b: Box, by: number): boolean => a.x0 - by <= b.x1 && b.x0 <= a.x1 + by && a.y0 - by <= b.y1 && b.y0 <= a.y1 + by;

/** Whether a point is in a box, or no further out of it than `out`. */
export const holds = ({ x0, y0, x1, y1 }: Box, x: number, y: number, out = 0): boolean => x >= x0 - out && x <= x1 + out && y >= y0 - out && y <= y1 + out;

/** Shapes nearer than this, in points, are of one picture. */
const NEAR = 9;

/** Joins what is no further apart than `near`, until none is left to join. */
export function joinedBy<T extends { box: Box }>(shapes: T[], join: (a: T, b: T) => T, near = NEAR): T[] {
  const out: T[] = [];
  for (const shape of shapes) {
    let own = shape;
    for (let i = out.length - 1; i >= 0; i -= 1) {
      const other = out[i]!;
      if (!isBeside(own.box, other.box, near)) continue;
      own = join(own, other);
      out.splice(i, 1);
      i = out.length;
    }
    out.push(own);
  }
  return out;
}

/** A box of a PDF, which counts from the bottom, from the top left of its page. */
export const fromPdf = ([x0, y0, x1, y1]: number[], view: number[]): Box => ({ x0: x0! - view[0]!, y0: view[3]! - y1!, x1: x1! - view[0]!, y1: view[3]! - y0! });

/** A box of a printed page by its trim, from its box in the PDF. */
export const onTrimmed = (box: number[], { view, left, top }: { view: number[]; left: number; top: number }): Box => shifted(fromPdf(box, view), -left, -top);

/** A picture that only bleeds over the fold, by about 3 mm, is not on the page there. */
const FOLD_BLEED = 14;
/** Nor is one that goes over the fold about as far as it does over the other side of its page. */
const BLEED_ALIKE = 1.5;
/** No bleed is wider than this, in points. */
const BLEED_MAX = 43;

/** Whether an object is not printed, by its own setting or its layer's. */
export const isHidden = (item: Element, layers: Set<string>): boolean =>
  item.getAttribute("Visible") === "false" || item.getAttribute("Nonprinting") === "true" || layers.has(item.getAttribute("ItemLayer") ?? "");

/** A shape no thicker than this, in points, is a line. */
const LINE = 2;
/** Half as thick as a line is taken to be. */
const HAIR = 0.25;

/** Where the text frames and pictures of a book stand. */
export function readLayout(pkg: IdmlPackage, styles: IdmlStyles): Layout {
  const map = parseXml(pkg.designmap).documentElement!;
  const hiddenLayers = new Set(
    childrenOf(map, "Layer")
      .filter((layer) => layer.getAttribute("Visible") === "false" || layer.getAttribute("Printable") === "false")
      .map((layer) => layer.getAttribute("Self") ?? ""),
  );
  const layout: Layout = {
    pages: [], frames: [], graphics: [], shapes: [], unprinted: new Map(), hiddenLayers,
    isRightToLeft: /PageBinding="RightToLeft"/.test(pkg.preferences),
  };
  for (const [, story] of pkg.masters.join("").matchAll(/\bParentStory="([^"]+)"/g)) layout.unprinted.set(story!, "master");
  const threads = new Map<string, { frame: TextFrame; next: string; isFirst: boolean }>();
  for (const xml of pkg.spreads) readSpread(child(parseXml(xml).documentElement!, "Spread")!, layout, threads, styles);
  layout.frames = inThreads(threads);
  for (const { story } of layout.frames) layout.unprinted.delete(story);
  return layout;
}

function readSpread(spread: Element, layout: Layout, threads: Map<string, { frame: TextFrame; next: string; isFirst: boolean }>, styles: IdmlStyles): void {
  const own = matrixOf(spread);
  const first = layout.pages.length;
  const boxes = childrenOf(spread, "Page").map((page): Box => {
    const [top = 0, left = 0, bottom = 0, right = 0] = (page.getAttribute("GeometricBounds") ?? "").split(" ").map(Number);
    const box = boxAround([[left, top], [right, top], [left, bottom], [right, bottom]], times(matrixOf(page), own));
    const [name, file] = [page.getAttribute("Name") ?? "", page.getAttribute("BookFile")];
    layout.pages.push({ name, label: file ? `${file}#${name}` : name, ...(file && { file: Number(file) }), spread: first, left: box.x0, top: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0 });
    return box;
  });
  const isShown = spread.getAttribute("SpreadHidden") !== "true";

  /** The page that shows most of a box, and the box from its corner. */
  const place = (box: Box): Pick<Graphic, "page" | "pages" | "bled" | "box"> | null => {
    const shares = boxes.map((page) => overlap(box, page));
    const most = Math.max(...shares);
    // A frame without an area is a line.
    const at = most > 0 ? shares.indexOf(most) : -1;
    if (at < 0) return null;
    const main = boxes[at]!;
    const { x0, y0 } = main;
    const over = (page: Box): number => (overlap(box, page) > 0 ? Math.min(box.x1, page.x1) - Math.max(box.x0, page.x0) : 0);
    /** Whether it only bleeds over the fold, as it does over the other side of its page. */
    const bleedsOn = (page: Box): boolean => over(page) <= Math.min(BLEED_MAX, BLEED_ALIKE * (page.x0 > main.x0 ? main.x0 - box.x0 : box.x1 - main.x1));
    const pages = boxes.flatMap((page, i) => (i === at || (over(page) > FOLD_BLEED && !bleedsOn(page)) ? [first + i] : []));
    const bled = boxes.flatMap((page, i) => (i !== at && over(page) > FOLD_BLEED && bleedsOn(page) ? [first + i] : []));
    return { page: first + at, pages, ...(bled.length && { bled }), box: { x0: box.x0 - x0, y0: box.y0 - y0, x1: box.x1 - x0, y1: box.y1 - y0 } };
  };
  const leave = (item: Element, why: "hidden" | "pasteboard"): void => {
    for (const frame of [item, ...Array.from(item.getElementsByTagName("*"))]) {
      if (FRAMES.has(frame.localName!)) layout.unprinted.set(frame.getAttribute("ParentStory") ?? "", why);
    }
  };

  /** Notes what an item draws of itself: its ground, or the line around it. */
  const draw = (item: Element, placed: { page: number; pages: number[]; box: Box }): void => {
    const { set, fill, colour } = drawnAs(item, styles);
    const { x0, y0, x1, y1 } = placed.box;
    const from = layout.pages[placed.page]!;
    // A tint under 0 is that of the colour itself.
    const percent = Number(set.get("FillTint") ?? -1);
    const isFilled = colour === fill && !childElements(item).some(isItem);
    const filled = isFilled && { fill: { tint: percent >= 0 ? percent / 100 : 1, story: FRAMES.has(item.localName!) ? (item.getAttribute("ParentStory") ?? "") : null } };
    // One over the fold is on both pages.
    if (colour) for (const page of placed.pages) {
      const { left, top, width, height } = layout.pages[page]!;
      const box = clipped(shifted(placed.box, from.left - left, from.top - top), { x0: 0, y0: 0, x1: width, y1: height });
      layout.shapes.push({ page, box, isLine: Math.min(x1 - x0, y1 - y0) <= LINE, colour, isOutline: colour !== fill, ...filled });
    }
  };

  /** `through` is the shape that `parent` is pasted into, which shows no more of it than its own box. */
  const walk = (parent: Element, matrix: Matrix, through?: Box): void => {
    for (const item of childElements(parent)) {
      if (!isItem(item)) continue;
      if (!isShown || isHidden(item, layout.hiddenLayers)) {
        leave(item, "hidden");
        continue;
      }
      const inner = times(matrixOf(item), matrix);
      if (item.localName === "Group") {
        walk(item, inner, through);
        continue;
      }
      const points = outline(item);
      const drawn = points.length ? boxAround(points, inner) : null;
      // A line has no area, and would be on no page.
      const whole = drawn && item.localName === "GraphicLine" ? { x0: drawn.x0 - HAIR, y0: drawn.y0 - HAIR, x1: drawn.x1 + HAIR, y1: drawn.y1 + HAIR } : drawn;
      const seen = whole && through ? clipped(whole, through) : whole;
      const placed = seen && place(seen);
      if (!placed) {
        leave(item, "pasteboard");
        continue;
      }
      const id = item.getAttribute("Self") ?? "";
      if (FRAMES.has(item.localName!)) {
        const columns = Number(child(item, "TextFramePreference")?.getAttribute("TextColumnCount")) || 1;
        const frame = { story: item.getAttribute("ParentStory") ?? "", page: placed.page, box: placed.box, ...(columns > 1 && { columns }) };
        draw(item, placed);
        threads.set(id, { frame, next: item.getAttribute("NextTextFrame") ?? "n", isFirst: (item.getAttribute("PreviousTextFrame") ?? "n") === "n" });
        continue;
      }
      const file = placedFile(item);
      if (file !== null) {
        const { left, top } = layout.pages[placed.page]!;
        const turn = turnWithin(item, inner);
        layout.graphics.push({ id, ...placed, file, ...(turn && { turn }), ...(file && { source: sourceOf(item) }), ...(seen !== whole && { whole: shifted(whole!, -left, -top) }) });
      }
      else draw(item, placed);
      // What is pasted into a shape is shown through it.
      walk(item, inner, seen!);
    }
  };
  walk(spread, own);
}

/** The frames with each thread in its own order, at the place of its first frame. */
function inThreads(threads: Map<string, { frame: TextFrame; next: string; isFirst: boolean }>): TextFrame[] {
  const seen = new Set<string>();
  const frames: TextFrame[] = [];
  const follow = (from: string): void => {
    for (let id = from; threads.has(id) && !seen.has(id); id = threads.get(id)!.next) {
      seen.add(id);
      frames.push(threads.get(id)!.frame);
    }
  };
  for (const [id, { isFirst }] of threads) if (isFirst) follow(id);
  // A thread whose start is on no page.
  for (const id of threads.keys()) follow(id);
  return frames;
}

/** Where a graphic lies as seen from a page, which may be the other one of its spread. */
export function boxOn({ pages }: Layout, { box, page: main }: Pick<Graphic, "box" | "page">, page: number): Box {
  return shifted(box, pages[main]!.left - pages[page]!.left, pages[main]!.top - pages[page]!.top);
}

/** Lines this near are one, and one reaches from a place to another when it takes this much of the way. */
const ONE_LINE = 2.5;
const ACROSS = 0.8;

interface Edge {
  /** Where it goes along its own way, and at what place it lies. */
  from: number;
  to: number;
  at: number;
}

/** Whether lines at one place, in the order they begin, reach from a point to another. */
function isDrawn(edges: Edge[], start: number, end: number): boolean {
  let [reach, covered] = [start, 0];
  for (const { from, to } of edges) {
    covered += Math.max(0, Math.min(to, end) - Math.max(from, reach));
    reach = Math.max(reach, Math.min(to, end));
  }
  return covered >= ACROSS * (end - start);
}

/** Those of some lines at a place, in the order they begin. */
const edgesAt = (edges: Edge[], at: number): Edge[] => edges.filter((one) => Math.abs(one.at - at) <= ONE_LINE).sort((a, b) => a.from - b.from);

/** The places of lines, given in their order, that reach all the way between two of some places that follow each other. A drawing may have thousands. */
function linesAcross(edges: Edge[], places: number[]): number[] {
  const out: number[] = [];
  let [first, end, last] = [0, 0, -Infinity];
  for (const { at } of edges) {
    if (at === last || at - out.at(-1)! <= ONE_LINE) continue;
    last = at;
    while (at - edges[first]!.at > ONE_LINE) first += 1;
    while (end < edges.length && edges[end]!.at - at <= ONE_LINE) end += 1;
    const own = edges.slice(first, end).sort((a, b) => a.from - b.from);
    if (places.slice(1).some((to, i) => isDrawn(own, places[i]!, to))) out.push(at);
  }
  return out;
}

/** The lines of a table: where those that part its rows are down the page, and those that part its columns across it. */
export interface Grid {
  down: number[];
  across: number[];
  /** Whether the line over a cell, or at its left, is drawn there; without it the cell is one with that before it. Both count from 1, as the lines do. */
  isApart: (row: number, column: number, way: "over" | "left") => boolean;
}

/**
 * The table that shapes draw in a box; null without its outer lines and one within each way, and where there is a gap between its cells, as between frames that
 * each have a line of their own around them. `spots` are where its words are.
 */
export function gridOf(box: Box, shapes: Box[], spots: { x: number; y: number }[]): Grid | null {
  const isIn = ([from, to]: [number, number]) => ({ at }: Edge): boolean => at > from - ONE_LINE && at < to + ONE_LINE;
  const byPlace = (a: Edge, b: Edge): number => a.at - b.at;
  const flat = shapes.flatMap(({ x0, y0, x1, y1 }) => [{ from: x0, to: x1, at: y0 }, { from: x0, to: x1, at: y1 }]).filter(isIn([box.y0, box.y1])).sort(byPlace);
  const upright = shapes.flatMap(({ x0, y0, x1, y1 }) => [{ from: y0, to: y1, at: x0 }, { from: y0, to: y1, at: x1 }]).filter(isIn([box.x0, box.x1])).sort(byPlace);
  const [long, high] = [linesAcross(flat, [box.x0, box.x1]), linesAcross(upright, [box.y0, box.y1])];
  if (long.length < 2 || high.length < 2) return null;
  // Where some cells are joined into one, a line is there only beside the others.
  const [down, across] = [linesAcross(flat, high), linesAcross(upright, long)];
  if (down.length < 3 || across.length < 3) return null;
  /** Whether there is nothing between two lines, nor most of the lines that go the other way. */
  const hasGap = (lines: number[], others: number[], edges: Edge[], places: number[]): boolean =>
    lines.slice(1).some((to, i) => !places.some((one) => one > lines[i]! && one < to) && others.filter((at) => isDrawn(edgesAt(edges, at), lines[i]!, to)).length * 2 < others.length);
  if (hasGap(down, across, upright, spots.map(({ y }) => y)) || hasGap(across, down, flat, spots.map(({ x }) => x))) return null;
  return {
    down, across,
    isApart: (row, column, way) => (way === "over" ? isDrawn(edgesAt(flat, down[row - 1]!), across[column - 1]!, across[column]!) : isDrawn(edgesAt(upright, across[column - 1]!), down[row - 1]!, down[row]!)),
  };
}
