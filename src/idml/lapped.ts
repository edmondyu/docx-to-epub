import { areaOf, around, overlap } from "./layout.js";
import { isSame, type Judged } from "./judge.js";
import type { Box } from "./types.js";

/** A photograph this much of which lies over or under another is not whole without it. */
const LAPPED = 0.1;
/** An image that has this much of itself within a picture is of it. */
const WITHIN = 0.8;

/** What a picture shows of photographs, without the paper or the frame around them. */
export function photographIn(box: Box, images: Box[]): Box {
  const own = images.filter((one) => overlap(one, box) >= WITHIN * areaOf(one));
  return own.length ? own.reduce(around) : box;
}

/** The groups of photographs that print lays over each other, each over or under some other of its group; one that is all within another is no such. */
export function lappedIn(judged: Judged[], extentOf: (one: Judged) => Box): Judged[][] {
  const extents = new Map(judged.map((one) => [one, extentOf(one)]));
  const isLapped = (a: Judged, b: Judged): boolean => {
    const [p, q] = [extents.get(a)!, extents.get(b)!];
    return !isSame(p, q) && overlap(p, q) >= LAPPED * Math.min(areaOf(p), areaOf(q));
  };
  let groups: Judged[][] = [];
  for (const one of judged) {
    const own = groups.filter((group) => group.some((other) => isLapped(one, other)));
    groups = [...groups.filter((group) => !own.includes(group)), [...own.flat(), one]];
  }
  return groups.filter((group) => group.length > 1).map((group) => judged.filter((one) => group.includes(one)));
}

/** A group of them as one picture, laid as in print. */
export const asOne = (group: Judged[]): Judged => ({
  kind: "photo", parts: group.flatMap(({ parts }) => parts), box: group.map(({ box }) => box).reduce(around),
  caption: group.flatMap(({ caption }) => caption), words: group.flatMap(({ words }) => words),
});
