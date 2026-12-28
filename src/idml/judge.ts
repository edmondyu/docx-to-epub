import { PICTURE_TEXT_MAX, parsePictureResponse, type PictureItem, type PictureKind } from "../rules/pictures.js";
import type { PageCandidates } from "./candidates.js";
import { areaOf, around, overlap } from "./layout.js";
import type { Box } from "./types.js";

/** A picture to cut out of the page, settled from what the model says. */
export interface Judged {
  /** On the PDF's page, from its top left. */
  box: Box;
  kind: PictureKind;
  parts: string[];
  /** The texts that tell what the picture is of. */
  caption: string[];
  /** The texts printed in it that are of it. */
  words: string[];
}

export interface PageJudgement {
  judged: Judged[];
  decoration: string[];
  /** Left out for someone to look at, with the reason. */
  unsure: { ids: string[]; reason: "unsure" | "no-reply" | "not-taken" | "table" }[];
  /** Chosen, but cannot go in whole: the book has some of it, or it goes on over the page. */
  refused: { one: Judged; reason: "taken" | "cut" }[];
}

/** A picture under this share of the page may be an ornament; one large painting may well serve several pages. */
export const SMALL = 0.06;
/** A small picture printed on this many pages dresses them. */
const ORNAMENT_PAGES = 3;
/** Two pictures that share this much of the smaller show the same. */
const SAME = 0.5;

/** The candidates of a page as the model is told of them: nothing of the book but what is on it. */
export function judgeItems({ trim, candidates }: PageCandidates): PictureItem[] {
  const [width, height] = [trim.x1 - trim.x0, trim.y1 - trim.y0];
  const percent = (value: number, whole: number): number => Math.round((value / whole) * 100);
  return candidates.map(({ id, kind, box, share, repeats, text }) => {
    const place = [percent(box.x0 - trim.x0, width), percent(box.y0 - trim.y0, height), percent(box.x1 - trim.x0, width), percent(box.y1 - trim.y0, height)].join(",");
    const letters = Array.from(text);
    const words = letters.length > PICTURE_TEXT_MAX ? `${letters.slice(0, PICTURE_TEXT_MAX - 1).join("")}…` : text;
    return { id, kind, place, share: Math.round(share * 100) / 100, ...(repeats > 1 && share < SMALL && { repeats }), ...(words && { text: words }) };
  });
}

/** The candidates by picture, as one may be offered whole and by its halves. */
function apart(candidates: PageCandidates["candidates"]): string[][] {
  const groups: { box: Box; ids: string[] }[] = [];
  for (const { id, box } of [...candidates].sort((a, b) => areaOf(b.box) - areaOf(a.box))) {
    const own = groups.find((one) => overlap(one.box, box) > SAME * areaOf(box));
    if (own) own.ids.push(id);
    else groups.push({ box, ids: [id] });
  }
  return groups.map(({ ids }) => ids);
}

/** This near, in points, a box reaches the side of its page. */
const AT_SIDE = 2;

/** The picture over the binding that what is drawn up to there is but a part of, saying nothing else, as only the InDesign file tells that it goes on. */
function cutWhole({ trim, candidates }: PageCandidates, { box, text, graphics, isCut }: PageCandidates["candidates"][number]): PageCandidates["candidates"][number] | undefined {
  if (isCut || graphics?.length) return undefined;
  return candidates.find((one) => one.cutAt && one.kind !== "text" && one.graphics?.length && one.text === text && overlap(one.box, box) >= WITHIN * areaOf(box)
    && [one.box, box].every((own) => Math.abs(own[one.cutAt!] - trim[one.cutAt!]) <= AT_SIDE));
}

/** Settles what to do with a page: the model only names numbers, and a reply that is not as asked for counts as none, which `isRefused` says asking again will not change. */
export function settle(page: PageCandidates, reply: unknown, isRefused = false): PageJudgement {
  const { candidates } = page;
  const found = parsePictureResponse(reply, candidates);
  if (!found) {
    const all = candidates.filter(({ kind, isTaken }) => kind !== "text" && !isTaken);
    return { judged: [], decoration: [], unsure: apart(all).map((ids) => ({ ids, reason: isRefused ? "not-taken" : "no-reply" })), refused: [] };
  }
  const byId = new Map(candidates.map((one) => [one.id, one]));
  const judged: Judged[] = [];
  // A part of a picture over the binding stands for all of it.
  const wholes = new Map(found.pictures.flatMap(({ parts }) => parts).flatMap((id) => {
    const whole = cutWhole(page, byId.get(id)!);
    return whole ? [[id, whole.id] as const] : [];
  }));
  const shown = new Set(wholes.values());
  // What the book has already, or shows by a part of it, is neither left out nor in doubt.
  const isLeft = (id: string): boolean => !byId.get(id)!.isTaken && !shown.has(id);
  const decoration = found.decoration.filter(isLeft);
  const unsure: PageJudgement["unsure"] = apart(found.unsure.filter(isLeft).map((id) => byId.get(id)!)).map((ids) => ({ ids, reason: "unsure" }));
  const refused: PageJudgement["refused"] = [];
  const taken = candidates.filter(({ isTaken }) => isTaken);
  // Two that are parts of one whole are one picture.
  const named: (typeof found.pictures)[number][] = [];
  for (const one of found.pictures) {
    const parts = [...new Set(one.parts.map((id) => wholes.get(id) ?? id))];
    const same = named.find((other) => other.parts.some((id) => shown.has(id) && parts.includes(id)));
    if (!same) named.push({ ...one, parts });
    // Drawn with labels is more to keep than a photograph, and a table is told of only where all say so.
    else Object.assign(same, { kind: [same.kind, one.kind].find((kind) => kind === "diagram") ?? [same.kind, one.kind].find((kind) => kind !== "table") ?? "table", parts: [...new Set([...same.parts, ...parts])], caption: [...new Set([...(same.caption ?? []), ...(one.caption ?? [])])], words: [...new Set([...(same.words ?? []), ...(one.words ?? [])])] });
  }
  for (const { parts: told, kind, caption = [], words = [] } of named) {
    const chosen = told.map((id) => byId.get(id)!);
    const own = chosen.filter(({ isTaken }) => !isTaken);
    // The book has it already.
    if (!own.length) continue;
    const parts = own.map(({ id }) => id);
    const box = own.map((one) => one.box).reduce(around);
    const one = { kind, parts, box, caption, words };
    if (own.every(({ share, repeats }) => share < SMALL && repeats >= ORNAMENT_PAGES)) decoration.push(...parts);
    else if (kind === "table") unsure.push({ ids: parts, reason: "table" });
    else if (own.some(({ isCut }) => isCut)) refused.push({ one, reason: "cut" });
    // Of a picture the book has in part, the rest would stand apart from it.
    else if (own.length < chosen.length || taken.some((other) => isSame(other.box, box))) refused.push({ one, reason: "taken" });
    else judged.push(one);
  }
  return { judged, decoration, unsure, refused };
}

/** Whether two boxes share so much that they show the same. */
export const isSame = (a: Box, b: Box): boolean => overlap(a, b) > SAME * Math.min(areaOf(a), areaOf(b));

/** So much of a box is within another that shows it too. */
const WITHIN = 0.8;

/** Those of `caption` that stand no nearer to any other of `all` than to `own`. */
export function captionsOf(own: Box, all: { box: Box }[], caption: string[], candidates: PageCandidates["candidates"]): string[] {
  const gap = (a: Box, b: Box): number => Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1));
  return caption.filter((id) => {
    const text = candidates.find((one) => one.id === id)!.box;
    return all.every((one) => gap(own, text) <= gap(one.box, text));
  });
}

/** One of the candidates within a picture that cannot go in, with those of its captions that stand nearest to it. */
export function partOf({ box, parts, caption }: Judged, id: string, candidates: PageCandidates["candidates"]): Judged | null {
  const inside = candidates.filter((one) => one.kind !== "text" && !parts.includes(one.id) && overlap(one.box, box) >= WITHIN * areaOf(one.box));
  const own = inside.find((one) => one.id === id);
  if (!own) return null;
  return { kind: "photo", parts: [id], box: own.box, caption: captionsOf(own.box, inside, caption, candidates), words: [] };
}

/** The larger pictures among `judged` that show one of them too, as a spread is offered whole and by its pages, and a reply may choose both. */
export function largerOf(one: Judged, judged: Judged[]): Judged[] {
  const [at, own] = [judged.indexOf(one), areaOf(one.box)];
  return judged.filter((other, i) => i !== at && (areaOf(other.box) > own || (areaOf(other.box) === own && i < at)) && overlap(one.box, other.box) > SAME * own);
}
