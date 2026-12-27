// What a model is asked of the pictures on a page of a printed book, and how its reply is read.

export type PictureKind = "plate" | "diagram" | "photo" | "table" | "logo";

/** One thing on a page by the number it is shown with, as the model is told of it. */
export interface PictureItem {
  /** P1, P2 for what may be a picture; T1, T2 for words. */
  id: string;
  kind: "picture" | "drawing" | "table" | "text";
  /** Its left, top, right and bottom, in hundredths of the page. */
  place: string;
  /** The share of the page it takes. */
  share: number;
  /** How many pages of the book show the same small picture, when more than one. */
  repeats?: number;
  text?: string;
}

/** What the model says of a page, by the numbers it was shown. */
export interface PictureJudgement {
  /** `description` is what the picture shows in a few words, from a model that was asked for it. */
  pictures: { parts: string[]; kind: PictureKind; caption?: string[]; words?: string[]; description?: string }[];
  decoration: string[];
  unsure: string[];
}

const KINDS: ReadonlySet<string> = new Set<PictureKind>(["plate", "diagram", "photo", "table", "logo"]);
/** No text of an item is longer than this. */
export const PICTURE_TEXT_MAX = 200;
/** Nor is a description that is of any use. */
const DESCRIPTION_MAX = 300;

const isList = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === "string");

/** The model's reply if it is one, null when anything in it is not as asked for. */
export function parsePictureResponse(reply: unknown, items: Pick<PictureItem, "id" | "kind">[]): PictureJudgement | null {
  if (typeof reply !== "object" || reply === null) return null;
  const { pictures, decoration, unsure } = reply as Record<string, unknown>;
  if (!Array.isArray(pictures) || !isList(decoration) || !isList(unsure)) return null;
  const drawn = new Set(items.filter(({ kind }) => kind !== "text").map(({ id }) => id));
  const texts = new Set(items.filter(({ kind }) => kind === "text").map(({ id }) => id));
  for (const one of pictures as Record<string, unknown>[]) {
    if (typeof one !== "object" || one === null || !isList(one.parts) || !one.parts.length || !KINDS.has(one.kind as string)) return null;
    for (const list of [one.caption ?? [], one.words ?? []]) if (!isList(list) || list.some((id) => !texts.has(id))) return null;
  }
  const own = (pictures as PictureJudgement["pictures"]).map(({ description, ...one }) => ({
    ...one, caption: one.caption ?? [], words: one.words ?? [],
    // One that is not as asked for goes, without the rest of the reply.
    ...(typeof description === "string" && description.trim() && description.length <= DESCRIPTION_MAX && { description: description.trim() }),
  }));
  // Every number once, and none that was not shown.
  const told = [...own.flatMap(({ parts }) => parts), ...decoration, ...unsure];
  if (told.length !== drawn.size || new Set(told).size !== told.length || told.some((id) => !drawn.has(id))) return null;
  const used = own.flatMap(({ caption, words }) => [...caption, ...words]);
  if (new Set(used).size !== used.length) return null;
  return { pictures: own, decoration, unsure };
}

/** What the model is told; what is particular to a page goes into `pictureContents`. */
export const PICTURE_PROMPT = `You look at one page, or one spread of two pages, of a printed book, and decide which of the numbered items are pictures to keep in the e-book.

Red boxes marked P1, P2, … are items that may be pictures. Blue boxes marked T1, T2, … are the book's own text. The boxes and numbers were added for you and are not printed. Boxes may overlap: a picture across a spread is offered whole and as each page; choose the one that fits what is printed.

Reply with JSON:
- "pictures": the pictures to keep, in reading order (a vertical Chinese book reads from the right page to the left). For each:
  - "parts": the P numbers that together make this one picture. A diagram often comes in several parts; two separate pictures are two entries.
  - "kind": "plate" (a drawing, painting or photograph of something, that fills a page or opens a chapter), "diagram" (shapes, arrows and labels that explain something, or blanks for the reader to fill in), "photo" (a photograph or drawing within the text), "table" (a table or form with its cells) or "logo" (the mark of a publisher, or a code to scan).
  - "caption": the T numbers printed outside the picture that say what it is.
  - "words": the T numbers printed inside the picture that belong to it, such as labels and cells.
  - "description": what the picture shows, for a reader who cannot see it: one short phrase of at most 30 characters in Chinese or Japanese, or 20 words in other languages. Write in the language and script of the book's own text on the page (Traditional Chinese stays Traditional). Say only what is plainly seen; do not guess names, places, dates or meanings, and do not mention the boxes or numbers. Leave it out for a table, or when you cannot tell.
- "decoration": P numbers not to keep: backgrounds, tints, lines, borders, ornaments (small drawings beside a title or a running head, above all when "repeats" says they are printed on several pages), a pattern of repeated shapes that fills a page or lies behind a title, the edge of a picture that belongs to the facing page, boxes that only hold words, and any box whose content another chosen box already shows.
- "unsure": P numbers you cannot tell. When in doubt, use this rather than guess.

Ask of each item what it shows. If it shows a scene, a person, a thing or an explanation, it is a picture, also when text is printed over it. If it only dresses the page, it is decoration, however large it is. A faint picture behind the text of a page that also shows a clear picture of its own is a background; a faint picture that is the only one of its page is a picture.

Every P number must appear exactly once, in "parts", "decoration" or "unsure". Use only numbers that are listed. A T number may appear at most once. A sentence of the running text beside a picture is neither its caption nor its words. Settle which items are pictures first; a description never changes that.`;

const LIST = { type: "array", items: { type: "string" } };

/** The shape of the reply, in plain OpenAPI. */
export const PICTURE_RESPONSE_SCHEMA: object = {
  type: "object",
  properties: {
    pictures: {
      type: "array",
      items: { type: "object", properties: { parts: LIST, kind: { type: "string", enum: [...KINDS] }, caption: LIST, words: LIST, description: { type: "string" } }, required: ["parts", "kind", "caption", "words"] },
    },
    decoration: LIST,
    unsure: LIST,
  },
  required: ["pictures", "decoration", "unsure"],
};


/** The list that goes with the numbered page, an item a line. */
export const pictureContents = (items: PictureItem[]): string =>
  items.map(({ id, kind, place, share, repeats, text }) => JSON.stringify({ id, kind, place, share, ...(repeats && { repeats }), ...(text && { text }) })).join("\n");
