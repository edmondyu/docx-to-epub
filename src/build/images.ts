import type { Element } from "@xmldom/xmldom";
import { A, R, VML, childElements, contentElements, isNs } from "../docx/xml.js";
import { escapeHtml } from "../text/html.js";
import type { DocxPackage, ImageCrop, ImageRef, ImageShown } from "../types.js";

export const WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";

const MEDIA_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

export interface ParagraphImage {
  relId: string;
  path: string | undefined;
  /** Missing when the relationship or its file is not in the docx. */
  data: Uint8Array | undefined;
  /** The alt text Word stores on the picture. */
  description: string;
  shown: ImageShown;
}

const attr = (element: Element | undefined, name: string): string => element?.getAttribute(name) ?? "";

/** A part of the whole, which DrawingML writes in thousandths of a per cent or, in strict files, as 12.5%. */
const share = (value: string): number => (value.endsWith("%") ? parseFloat(value) / 100 : Number(value) / 100_000) || 0;

/** The same of VML, which writes a decimal, or 65536ths with an f. */
const vmlShare = (value: string): number => (/f$/i.test(value) ? parseFloat(value) / 65_536 : parseFloat(value)) || 0;

/** The crop, none when nothing is cut; a side below 0 only adds a margin, which is not output. */
function cropFrom(sides: number[]): ImageCrop | undefined {
  const [left, top, right, bottom] = sides.map((side) => Math.max(0, side)) as [number, number, number, number];
  return left || top || right || bottom ? { left, top, right, bottom } : undefined;
}

/** Shapes that show the whole picture, or all but the tips of its corners. */
const WHOLE_SHAPES = new Set(["", "rect", "roundRect"]);

/** How Word crops, turns and shapes the picture of a blip or a v:imagedata. */
function shownAs(picture: Element): ImageShown {
  if (picture.namespaceURI === VML) {
    return { crop: cropFrom(["cropleft", "croptop", "cropright", "cropbottom"].map((name) => vmlShare(attr(picture, name)))), turn: 0, isShaped: false };
  }
  const fill = picture.parentNode as Element | null;
  const holder = fill?.parentNode as Element | null;
  const source = childElements(fill ?? picture).find((child) => isNs(child, A, "srcRect"));
  // The fill of a drawn shape is a part of its properties, while a picture has them beside it.
  const properties = holder?.localName === "spPr" ? holder : holder && childElements(holder).find(({ localName }) => localName === "spPr");
  const parts = properties ? childElements(properties) : [];
  const turn = Number(attr(parts.find((part) => isNs(part, A, "xfrm")), "rot")) / 60_000;
  const shape = attr(parts.find((part) => isNs(part, A, "prstGeom")), "prst");
  return {
    crop: cropFrom(["l", "t", "r", "b"].map((name) => share(attr(source, name)))),
    turn: ((turn % 360) + 360) % 360,
    isShaped: !WHOLE_SHAPES.has(shape) || parts.some((part) => isNs(part, A, "custGeom")),
  };
}

/** The descr of the drawing holding a DrawingML picture, or the alt of a VML shape. */
function description(picture: Element): string {
  for (let node = picture.parentNode as Element | null; node; node = node.parentNode as Element | null) {
    if (node.namespaceURI === VML) return node.getAttribute("alt") ?? "";
    if (isNs(node, WP, "inline") || isNs(node, WP, "anchor")) {
      const docPr = Array.from(node.childNodes).find((child) => (child as Element).localName === "docPr");
      return (docPr as Element | undefined)?.getAttribute("descr") ?? "";
    }
  }
  return "";
}

/** The relationship of a DrawingML or VML picture, null for any other element. */
export const pictureRelId = (element: Element): string | null =>
  (isNs(element, A, "blip")
    ? element.getAttributeNS(R, "embed")
    : isNs(element, VML, "imagedata")
      ? element.getAttributeNS(R, "id")
      : null) || null;

/** Every picture of a paragraph, DrawingML and VML, in document order. */
export function paragraphImages(p: Element, pkg: DocxPackage): ParagraphImage[] {
  const images: ParagraphImage[] = [];
  for (const element of contentElements(p)) {
    const relId = pictureRelId(element);
    if (!relId) continue;
    const path = pkg.rels.get(relId);
    images.push({
      relId,
      path,
      data: path === undefined ? undefined : pkg.media.get(path),
      description: description(element).trim(),
      shown: shownAs(element),
    });
  }
  return images;
}

/** Tells pictures of one file apart; how far one is turned matters only to its crop. */
const cropKey = ({ crop, turn, isShaped }: ImageShown = { turn: 0, isShaped: false }): string => JSON.stringify([crop ?? null, crop ? turn : 0, isShaped]);

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a === b || (a.length === b.length && a.every((byte, i) => byte === b[i]));

/** The book's images, each distinct file stored once for each way it is cropped. */
export class ImageStore {
  readonly images: ImageRef[] = [];
  /** What each zip path and crop was stored as, so a picture used again skips the byte comparison. */
  private readonly byPath = new Map<string, ImageRef>();

  add(data: Uint8Array, path: string, alt: string, origin: { paragraph: number; relId: string }, shown?: ImageShown): ImageRef {
    const crop = cropKey(shown);
    const key = `${crop}|${path}`;
    const image =
      this.byPath.get(key) ??
      this.images.find((stored) => sameBytes(stored.data, data) && cropKey(stored.shown) === crop) ??
      Object.assign(this.store(data, path, alt, origin), { shown });
    this.byPath.set(key, image);
    return image;
  }

  /** Stores a table's picture, each its own. */
  addTable(data: Uint8Array, mediaType: string, alt: string, paragraph: number): ImageRef {
    const image = { ...this.store(data, "table.png", alt, { paragraph, relId: "" }), mediaType, isTable: true };
    this.images[this.images.length - 1] = image;
    return image;
  }

  private store(data: Uint8Array, path: string, alt: string, origin: { paragraph: number; relId: string }): ImageRef {
    const ext = /\.[^./]+$/.exec(path)?.[0].toLowerCase() ?? ".png";
    const id = `image_${String(this.images.length + 1).padStart(3, "0")}`;
    const image = { id, href: `Images/${id}${ext}`, data, mediaType: MEDIA_TYPES[ext] ?? "image/jpeg", alt, ...origin };
    this.images.push(image);
    return image;
  }
}

/**
 * A centred picture: the centring class also clears the paragraph's first-line indent,
 * which would push the inline-block picture past the margin.
 */
export const imageHtml = (image: ImageRef, classes: string[], alt: string): string =>
  `<p class="align-center"><img class="${["fit", ...classes].join(" ")}" ` +
  `src="../${image.href}" alt="${escapeHtml(alt)}"/></p>`;

/** A table's picture; its class keeps it from being shrunk to share a page with a caption, or hiding a title. */
export const tableHtml = (image: ImageRef, number: number): string =>
  imageHtml(image, ["table-picture"], image.alt).replace("<img ", `<img data-table="${number}" `).replaceAll("\n", "&#10;");

/** The pictures, the first given the id of a bookmark that a link leads to. */
export const withId = ([first, ...rest]: string[], id: string | null): string[] =>
  first === undefined ? [] : [id === null ? first : first.replace("<img ", `<img id="${id}" `), ...rest];

export const isTablePicture = (html: string): boolean => /<img [^>]*data-table=/.test(html);

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Takes the centred paragraph imageHtml wrote for the picture at `href` out of the markup, all but the place a link leads to. */
export const removeImage = (html: string, href: string): string =>
  html.replace(
    new RegExp(`<p class="align-center"><img (?:id="([^"]*)" )?[^>]*src="\\.\\./${escapeRegExp(href)}"[^>]*/></p>(\\n?)`, "g"),
    (_, id: string | undefined, end: string) => (id ? `<div id="${id}"></div>${end}` : ""),
  );

/** Points imageHtml's markup at the pictures' new files, by old href, in one pass. */
export function renameImages(html: string, renames: Map<string, string>): string {
  if (!renames.size) return html;
  const hrefs = new RegExp(`src="\\.\\./(${[...renames.keys()].map(escapeRegExp).join("|")})"`, "g");
  return html.replace(hrefs, (_, href: string) => `src="../${renames.get(href)!}"`);
}
