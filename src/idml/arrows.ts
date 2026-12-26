import type { Element } from "@xmldom/xmldom";
import { outlinesOf, type Matrix } from "./layout.js";

/** One arrow: where it points, on which sides of its shaft its head stands out, and how high the shaft is. */
interface Arrow {
  isRight: boolean;
  isOver: boolean;
  isUnder: boolean;
  axis: number;
}
type Point = [number, number];

/** An arrow is at the least so many times as long as it is high. */
const LONG = 1.8;
/** The shaft and the end of an arrow take no more than this of its height. */
const THIN = 0.4;
/** The head of an arrow is within this share of its length from its end. */
const HEAD = 0.6;
/** How long an arrow among words is at the most, in letters. */
const LETTERS = 5;

/** The arrow that a drawn outline is of, which runs from left to right or back. */
function arrowOf(points: Point[]): Arrow | null {
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [length, height] = [right - left, bottom - top];
  if (points.length < 5 || !height || length < height * LONG) return null;
  const at = (x: number): number[] => points.flatMap((one) => (Math.abs(one[0] - x) < length * 0.02 ? [one[1]] : []));
  for (const isRight of [true, false]) {
    const [tip, tail] = isRight ? [at(right), at(left)] : [at(left), at(right)];
    const thick = Math.max(...tail) - Math.min(...tail);
    const axis = (Math.max(...tail) + Math.min(...tail)) / 2;
    const near = Math.max(thick, height * 0.2);
    if (thick > height * THIN || !tip.every((y) => Math.abs(y - axis) <= near)) continue;
    const wings = points.filter(([, y]) => Math.abs(y - axis) > near);
    const isHead = ([x]: Point): boolean => (isRight ? right - x : x - left) <= length * HEAD;
    if (wings.length && wings.every(isHead)) return { isRight, isOver: wings.some(([, y]) => y < axis), isUnder: wings.some(([, y]) => y > axis), axis };
  }
  return null;
}

/** The arrow that a line is, by what InDesign ends it with. */
function lineArrow(item: Element, points: Point[]): Arrow | null {
  const [start, end] = [points[0], points.at(-1)];
  if (points.length !== 2 || Math.abs(end![1] - start![1]) > 1 || start![0] === end![0]) return null;
  const [atStart, atEnd] = ["LeftLineEnd", "RightLineEnd"].map((name) => /Arrow/.test(item.getAttribute(name) ?? ""));
  if (atStart === atEnd) return null;
  return { isRight: atEnd === end![0] > start![0], isOver: true, isUnder: true, axis: start![1] };
}

/** The sign for an arrow that is drawn among words of this size, or for two that point against each other, as of a reaction that goes both ways; null for any other drawing. */
export function drawnArrow(item: Element, size: number, outer?: Matrix): string | null {
  // A drawing of many outlines is not read through.
  if (item.getElementsByTagName("GeometryPathType").length > 2) return null;
  const drawn = outlinesOf(item, outer);
  const all = drawn.flatMap(({ points }) => points);
  if (!all.length) return null;
  const spanOf = (at: 0 | 1): number => Math.max(...all.map((one) => one[at])) - Math.min(...all.map((one) => one[at]));
  if (spanOf(0) > size * LETTERS || spanOf(1) > size * 1.5) return null;
  const arrows = drawn.map(({ item: own, points }) => (own.localName === "GraphicLine" ? lineArrow(own, points) : arrowOf(points)));
  const [upper, lower] = arrows.sort((a, b) => (a?.axis ?? 0) - (b?.axis ?? 0));
  if (!upper || lower === null) return null;
  const isFull = ({ isOver, isUnder }: Arrow): boolean => isOver && isUnder;
  if (!lower) return isFull(upper) ? (upper.isRight ? "→" : "←") : null;
  if (upper.isRight === lower.isRight || isFull(upper) !== isFull(lower)) return null;
  if (isFull(upper)) return upper.isRight ? "⇄" : "⇆";
  // The halves of their heads are on the outer sides.
  return upper.isOver && lower.isUnder ? (upper.isRight ? "⇌" : "⇋") : null;
}
