import type { PdfSource } from "../tables/pdf.js";
import { parsePictureResponse, type PictureJudgement, type PictureKind } from "../rules/pictures.js";
import { pageCandidates, pagesToJudge, type Candidate, type PageCandidates } from "./candidates.js";
import { cropped, scaled, squaresOf, withoutText } from "./capture.js";
import { append } from "./lists.js";
import type { JudgedPage } from "./plates.js";
import { SMALL } from "./judge.js";
import { areaOf, likeness, overlap, shifted } from "./layout.js";
import type { IdmlBook } from "./read.js";
import { remembered } from "./remember.js";
import type { Box } from "./types.js";

/** One picture where it is offered on a page. */
export interface Shown {
  page: PageCandidates;
  one: Candidate;
}

/** The same picture is shown as large to this much. */
const SIZE = 0.05;
/** Drawn at so many pixels to the point, as finer ones make thin lines too pale to tell, and told by the colours of so many squares across and down, or half of them for a small one. */
const SCALE = 1;
const SQUARES = 128;
/** A square is the same when no colour of it is further off, of 255. */
const COLOUR = 16;
/** With less between its lightest and its darkest there is nothing to tell a picture by. */
const PLAIN = 48;
/** Letters reach this much out of their box, in points. */
const PAD = 3;
/** This much must be free of text for two to be told the same. */
const SEEN = 0.5;
/** One picture is on another when this much of it is. */
const WITHIN = 0.9;

const isIn = (box: Box, larger: Box): boolean => overlap(box, larger) >= WITHIN * areaOf(box);
const isOpen = ({ kind, isTaken }: Candidate): boolean => kind !== "text" && !isTaken;
/** Whether one may stand for others: no table, which its words tell of, and no ornament. */
const isPicture = (one: Candidate): boolean => isOpen(one) && one.kind !== "table" && one.share >= SMALL;

interface Like {
  first: number;
  page: PageCandidates;
  pairs: Map<Candidate, Candidate>;
}

const offered = new WeakMap<IdmlBook, Map<number, Promise<PageCandidates>>>();
const likes = new WeakMap<IdmlBook, Map<number, Promise<Like | null>>>();
const drawn = new WeakMap<PageCandidates, Map<number, Promise<Map<string, Float64Array | null>>>>();

/** The candidates of a page, which are asked for again to find those alike. */
export const candidatesOn = (book: IdmlBook, pdf: PdfSource, number: number): Promise<PageCandidates> => remembered(offered, book, number, () => pageCandidates(book, pdf, number));

/** The colours of the pictures of a page by squares, those with text printed over them told by NaN, as titles differ where the picture does not. */
async function looksOn(pdf: PdfSource, { number, candidates }: PageCandidates): Promise<Map<string, Float64Array | null>> {
  const raster = await withoutText(pdf, number, SCALE);
  return new Map(candidates.filter(isPicture).map(({ id, box }) => {
    const shown = cropped(raster, scaled(box, SCALE));
    const least = Math.min(shown.width, shown.height);
    const count = least < SQUARES ? SQUARES / 2 : SQUARES;
    if (least < count) return [id, null];
    const [across, down] = [(box.x1 - box.x0) / count, (box.y1 - box.y0) / count];
    const texts = candidates.filter((one) => one.kind === "text" && overlap(one.box, box) > 0);
    const look = squaresOf(shown, count, count);
    for (let at = 0; at < count * count; at += 1) {
      const [x, y] = [box.x0 + (at % count) * across, box.y0 + Math.floor(at / count) * down];
      const square = { x0: x - PAD, y0: y - PAD, x1: x + across + PAD, y1: y + down + PAD };
      if (texts.some((one) => overlap(one.box, square) > 0)) look.fill(NaN, at * 3, at * 3 + 3);
    }
    return [id, look];
  }));
}
const lookOf = async (pdf: PdfSource, { page, one }: Shown): Promise<Float64Array | null> => (await remembered(drawn, page, page.number, () => looksOn(pdf, page))).get(one.id) ?? null;

const isNear = (a: number, b: number): boolean => Math.abs(a - b) <= SIZE * Math.max(a, b);
const isSized = ({ box: a }: Pick<Candidate, "box">, { box: b }: Pick<Candidate, "box">): boolean => isNear(a.x1 - a.x0, b.x1 - b.x0) && isNear(a.y1 - a.y0, b.y1 - b.y0);

/** Whether two places show the same picture as large: the same file cut alike, where that is known, and the PDF draws the same there. */
async function isSame(pdf: PdfSource, a: Shown, b: Shown): Promise<boolean> {
  if (a.one.kind !== b.one.kind || !isSized(a.one, b.one)) return false;
  const [own, other] = [a.one.source, b.one.source];
  if (own && other && (own.file !== other.file || own.crop.some((side, i) => Math.abs(side - other.crop[i]!) > SIZE))) return false;
  const [look, others] = [await lookOf(pdf, a), await lookOf(pdf, b)];
  if (!look || look.length !== others?.length) return false;
  let seen = 0;
  const [least, most] = [[255, 255, 255], [0, 0, 0]];
  for (let i = 0; i < look.length; i += 1) {
    const off = Math.abs(look[i]! - others[i]!);
    if (off > COLOUR) return false;
    if (Number.isNaN(off)) continue;
    seen += 1;
    least[i % 3] = Math.min(least[i % 3]!, look[i]!);
    most[i % 3] = Math.max(most[i % 3]!, look[i]!);
  }
  return seen >= SEEN * look.length && most.some((value, c) => value - least[c]! >= PLAIN);
}

async function sameAmong(pdf: PdfSource, own: Shown, among: Shown[]): Promise<Shown | undefined> {
  for (const one of among) if (await isSame(pdf, one, own)) return one;
  return undefined;
}

/** The pictures shown on more pages than one, each with all its places. */
export async function alikeOn(pdf: PdfSource, pages: PageCandidates[]): Promise<Shown[][]> {
  const groups = new Map<Shown, Shown[]>();
  for (const page of pages) {
    const firsts = [...groups.keys()];
    const found: Shown[] = [];
    for (const one of page.candidates.filter(isPicture).sort((a, b) => areaOf(b.box) - areaOf(a.box))) {
      // Part of another is judged with it.
      if (found.some((larger) => isIn(one.box, larger.one.box))) continue;
      const own = { page, one };
      const first = await sameAmong(pdf, own, firsts.filter((shown) => !groups.get(shown)!.some((other) => other.page === page)));
      if (first) groups.get(first)!.push(own);
      else groups.set(own, [own]);
      found.push(own);
    }
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

/** The pictures of a page by those of another that are the same, null when it has any that the other has not. */
async function pairsOf(pdf: PdfSource, page: PageCandidates, first: PageCandidates): Promise<Map<Candidate, Candidate> | null> {
  const open = page.candidates.filter(isOpen);
  const among = first.candidates.filter(isPicture).map((one) => ({ page: first, one }));
  const pairs = new Map<Candidate, Candidate>();
  for (const one of open.filter(isPicture)) {
    // One shown twice on both pages is told by each.
    const taken = new Set(pairs.values());
    const same = await sameAmong(pdf, { page, one }, [...among.filter((shown) => !taken.has(shown.one)), ...among.filter((shown) => taken.has(shown.one))]);
    if (same) pairs.set(one, same.one);
  }
  // What is part of a picture is known by where it is on it.
  const whole = [...pairs];
  for (const one of open) {
    // A line has no area to be found by.
    if (pairs.has(one) || areaOf(one.box) < 1) continue;
    const [larger, other] = whole.find(([own]) => isIn(one.box, own.box)) ?? [];
    if (!larger || !other) return null;
    const there = shifted(one.box, other.box.x0 - larger.box.x0, other.box.y0 - larger.box.y0);
    const part = first.candidates.find((own) => isOpen(own) && own.kind === one.kind && likeness(own.box, there) >= WITHIN);
    // It was not on the page that was asked about.
    if (!part) return null;
    pairs.set(one, part);
  }
  return pairs.size ? pairs : null;
}

/** The earlier page to be judged that shows all the pictures of this one, whose reply does for both. */
export const firstLike = (book: IdmlBook, pdf: PdfSource, number: number): Promise<Like | null> => remembered(likes, book, number, async () => {
  const numbers = pagesToJudge(book);
  const page = await candidatesOn(book, pdf, number);
  if (!page.candidates.some(isPicture)) return null;
  for (const first of numbers.slice(0, Math.max(0, numbers.indexOf(number)))) {
    const pairs = await pairsOf(pdf, page, await candidatesOn(book, pdf, first));
    // One that is not asked about itself has no reply to give.
    if (pairs && !(await firstLike(book, pdf, first))) return { first, page, pairs };
  }
  return null;
});

/** Whether all the text in the pictures a reply names is told to be of them, as labels are. */
const areWordsOwn = (page: PageCandidates, { parts, caption = [], words = [] }: PictureJudgement["pictures"][number]): boolean =>
  page.candidates.filter(({ id }) => parts.includes(id)).flatMap(({ box }) => textsIn(page, box)).every((id) => words.includes(id) || caption.includes(id));
const textsIn = ({ candidates }: PageCandidates, box: Box): string[] => candidates.filter((one) => one.kind === "text" && overlap(one.box, box) > 0.5 * areaOf(one.box)).map(({ id }) => id);
export const isLabelled = (kind: string): boolean => kind === "diagram" || kind === "logo";

/** What a reply for one page says of another with the same pictures. */
function replyFor(page: PageCandidates, pairs: Map<Candidate, Candidate>, first: PageCandidates, reply: unknown): PictureJudgement | null {
  const said = parsePictureResponse(reply, first.candidates);
  if (!said) return null;
  const out: PictureJudgement = { pictures: [], decoration: [], unsure: [] };
  const own = new Map<string, string[]>();
  for (const [one, other] of pairs) append(own, other.id, one.id);
  const boxes = new Map(page.candidates.map(({ id, box }) => [id, box]));
  const [told, used] = [new Set<string>(), new Set<string>()];
  for (const picture of said.pictures) {
    const mine = picture.parts.flatMap((id) => (own.has(id) ? [own.get(id)!] : []));
    // The page may show it more often.
    for (let i = 0; mine.some((ids) => i < ids.length); i += 1) {
      const parts = mine.flatMap((ids) => ids[i] ?? []);
      const words = isLabelled(picture.kind) && areWordsOwn(first, picture) ? [...new Set(parts.flatMap((id) => textsIn(page, boxes.get(id)!)))].filter((id) => !used.has(id)) : [];
      for (const id of parts) told.add(id);
      for (const id of words) used.add(id);
      out.pictures.push({ parts, kind: picture.kind, caption: [], words, ...(parts.length === picture.parts.length && { description: picture.description }) });
    }
  }
  for (const id of said.unsure) out.unsure.push(...(own.get(id) ?? []));
  for (const { id, kind } of page.candidates) if (kind !== "text" && !told.has(id) && !out.unsure.includes(id)) out.decoration.push(id);
  return out;
}

/** The pages that were not shown to a model, as an earlier one has the same pictures, with what its reply says of them. */
export async function likeJudged(book: IdmlBook, pdf: PdfSource, judged: JudgedPage[]): Promise<JudgedPage[]> {
  if (!judged.length) return [];
  const byNumber = new Map(judged.map((one) => [one.page.number, one]));
  const out: JudgedPage[] = [];
  for (const number of pagesToJudge(book)) {
    if (byNumber.has(number)) continue;
    const like = await firstLike(book, pdf, number);
    const first = like && byNumber.get(like.first);
    if (first) out.push({ page: like.page, reply: replyFor(like.page, like.pairs, first.page, first.reply), ...(first.isRefused && { isRefused: true }) });
  }
  return out;
}

/** Who keeps this much of a picture keeps it, as only part of a page may be drawn on. */
const PART = 0.3;

/** What a model says of a picture: to keep it, not to, or nothing that is of use. */
function saysOf({ page, one }: Shown, reply: PictureJudgement | null): PictureJudgement["pictures"][number] | false | null {
  if (!reply) return null;
  const boxes = new Map(page.candidates.map(({ id, box }) => [id, box]));
  return reply.pictures.find(({ parts, kind }) => kind !== "table" && parts.some((id) => overlap(one.box, boxes.get(id)!) >= PART * areaOf(one.box))) ?? (reply.unsure.includes(one.id) ? null : false);
}

/** A reply that keeps a picture, or does not, whatever it said. */
function settled({ page, one }: Shown, { pictures, decoration, unsure }: PictureJudgement, kept: { kind: PictureKind; areWordsOwn: boolean } | null): PictureJudgement {
  const kind = kept?.kind;
  const own = new Set(page.candidates.filter((other) => other.kind !== "text" && (other === one || (kind ? isIn(other.box, one.box) : isIn(other.box, one.box) && overlap(other.box, one.box) >= PART * areaOf(one.box)))).map(({ id }) => id));
  const rest = pictures.map((other) => (other.parts.some((id) => own.has(id)) ? { ...other, parts: other.parts.filter((id) => !own.has(id)), description: undefined } : other)).filter(({ parts }) => parts.length);
  const before = kind ? pictures.find(({ parts }) => parts.some((id) => own.has(id))) : undefined;
  const used = new Set(rest.flatMap(({ caption = [], words = [] }) => [...caption, ...words]));
  const caption = (before?.caption ?? []).filter((id) => !used.has(id));
  // Of more than this one, or only of what is in it, what it says may not be of all this.
  const description = before?.parts.includes(one.id) && before.parts.every((id) => own.has(id)) ? before.description : undefined;
  const labels = kind && isLabelled(kind) && kept.areWordsOwn ? textsIn(page, one.box) : [];
  const words = [...new Set([...(before?.words ?? []), ...labels])].filter((id) => !used.has(id) && !caption.includes(id));
  return {
    pictures: kind ? [...rest, { parts: [one.id], kind: before?.kind ?? kind, caption, words, description }] : rest,
    decoration: [...new Set([...decoration, ...own])].filter((id) => !kind || id !== one.id),
    unsure: unsure.filter((id) => !own.has(id)),
  };
}

/**
 * Makes the replies for one picture on several pages the same, as each is judged by itself.
 * Where all its pages open a chapter, it is kept if any reply keeps it; elsewhere as most do, and when as many do not.
 * Those of `like` go by the reply of another page, so they have no say of their own.
 */
export async function agreed(pdf: PdfSource, asked: JudgedPage[], like: JudgedPage[], isOpening: (page: PageCandidates) => boolean): Promise<{ judged: JudgedPage[]; groups: Shown[][]; differing: { shown: Shown[]; isKept: boolean }[] }> {
  const judged = [...asked, ...like].sort((a, b) => a.page.number - b.page.number);
  const own = new Set(asked.map(({ page }) => page));
  const groups = await alikeOn(pdf, judged.map(({ page }) => page));
  const replies = new Map(judged.map(({ page, reply }) => [page, parsePictureResponse(reply, page.candidates)]));
  const differing: { shown: Shown[]; isKept: boolean }[] = [];
  for (const shown of groups) {
    const said = shown.map((one) => saysOf(one, replies.get(one.page)!));
    if (said.every(Boolean) || !said.some(Boolean)) continue;
    const votes = said.filter((_, i) => own.has(shown[i]!.page));
    const kept = votes.filter(Boolean).length;
    const isKept = kept > 0 && (shown.every(({ page }) => isOpening(page)) || kept >= votes.filter((one) => one === false).length);
    const at = said.findIndex(Boolean);
    const sample = said[at] as PictureJudgement["pictures"][number];
    const kind = { kind: sample.kind, areWordsOwn: areWordsOwn(shown[at]!.page, sample) };
    shown.forEach((one, i) => {
      const own = said[i];
      // One that keeps but part of it is brought in line too.
      if (isKept ? own && own.parts.includes(one.one.id) : !own) return;
      const ids = one.page.candidates.filter((other) => other.kind !== "text").map(({ id }) => id);
      replies.set(one.page, settled(one, replies.get(one.page) ?? { pictures: [], decoration: [], unsure: ids }, isKept ? kind : null));
    });
    differing.push({ shown, isKept });
  }
  return { judged: judged.map((one) => ({ ...one, reply: replies.get(one.page) })), groups, differing };
}
