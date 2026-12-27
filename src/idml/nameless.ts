import type { PictureItem } from "../rules/pictures.js";
import { parseDescriptionResponse } from "../rules/descriptions.js";
import type { PdfSource } from "../tables/pdf.js";
import { encodePng } from "../tables/png.js";
import type { ImageProcessor, ImageRef } from "../types.js";
import { candidatesOn } from "./alike.js";
import type { Candidate, PageCandidates } from "./candidates.js";
import type { PlacedImage } from "./codes.js";
import { usableDescription } from "./described.js";
import { judgeItems } from "./judge.js";
import { areaOf, clipped } from "./layout.js";
import { judgedScale, numberedPage } from "./numbered.js";
import type { IdmlBook } from "./read.js";
import type { Box } from "./types.js";
import { printedAt } from "./untold.js";

/** A picture that nothing in the book tells of. */
export interface NamelessPicture {
  /** The same each time the book is built, as long as the same pictures are chosen. */
  id: string;
  /** Its page of the PDF, counted from 1, and where it stands there. */
  number: number;
  box: Box;
  /** What it is described as in this EPUB, "" where it has only the plain name. */
  description: string;
  image: Pick<ImageRef, "data" | "mediaType">;
}

/** What a picture is to be described as: by a model, or by whoever makes the book, whose words stand as they are, and "" for the plain name. */
export interface PictureDescription {
  text: string;
  isByUser?: boolean;
}

/** What a picture cut out of the PDF is known by, which has no id of its own. */
export const plateId = ({ page, box: { x0, y0, x1, y1 } }: { page: number; box: Box }): string => ["cut", page, ...[x0, y0, x1, y1].map(Math.round)].join("-");

/** The pictures among `placed` that nothing tells of, with what they are described as. */
export function namelessPictures(book: Pick<IdmlBook, "print" | "match">, placed: (PlacedImage & { id: string })[], untold: ReadonlySet<string>, described: ReadonlyMap<string, string>): NamelessPicture[] {
  return placed.filter(({ image }) => untold.has(image.href)).map((one): NamelessPicture => ({
    id: one.id, ...printedAt(book, one), description: described.get(one.image.href) ?? "", image: { data: one.image.data, mediaType: one.image.mediaType },
  })).sort((a, b) => a.number - b.number || a.box.y0 - b.box.y0);
}

/** A page to show a model, by the prompt and `descriptionContents` of the rules. */
export interface PageToDescribe {
  /** The pictures asked for, by the numbers they are shown with. */
  ids: Record<string, string>;
  items: PictureItem[];
  /** The page with a number on each picture, as a JPEG. */
  image: Uint8Array;
}

/** Makes ready a page with the pictures on it to be described, null when none of them can be seen there. */
export async function pageOfNameless({ book, pdf, number, pictures, images }: { book: IdmlBook; pdf: PdfSource; number: number; pictures: Pick<NamelessPicture, "id" | "number" | "box">[]; images: ImageProcessor }): Promise<PageToDescribe | null> {
  const { trim, candidates } = await candidatesOn(book, pdf, number);
  const own = pictures.filter((one) => one.number === number).map(({ id, box }) => ({ of: id, box: clipped(box, trim) })).filter(({ box }) => box.x1 > box.x0 && box.y1 > box.y0);
  if (!own.length) return null;
  const shown = own.map(({ box }, i): Candidate => ({ id: `P${i + 1}`, kind: "picture", box, share: areaOf(box) / areaOf(trim), repeats: 0, text: "", paragraphs: [], isTaken: true }));
  const page: PageCandidates = { number, trim, candidates: [...shown, ...candidates.filter(({ kind }) => kind === "text")] };
  const scale = judgedScale(page);
  const { data } = await images.toSrgbJpeg(await encodePng(numberedPage(await pdf.render(number, scale), page, scale)));
  return { ids: Object.fromEntries(own.map(({ of }, i) => [`P${i + 1}`, of])), items: judgeItems(page), image: data };
}

/** What a reply says that can stand in the book, by the ids of the pictures. */
export function descriptionsIn({ ids, items }: Pick<PageToDescribe, "ids" | "items">, reply: unknown, language?: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const { id, text } of parseDescriptionResponse(reply, items)?.descriptions ?? []) {
    const said = usableDescription(text, language);
    // The same for two tells neither from the other.
    if (said && ![...out.values()].includes(said)) out.set(ids[id]!, said);
  }
  return out;
}
