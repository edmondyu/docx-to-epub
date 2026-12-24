import type { Element } from "@xmldom/xmldom";
import { A, R, VML, contentElements, isNs } from "../docx/xml.js";
import { escapeHtml } from "../text/html.js";
import type { DocxPackage, ImageRef } from "../types.js";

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
    });
  }
  return images;
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a === b || (a.length === b.length && a.every((byte, i) => byte === b[i]));

/** The book's images, each distinct file stored once. */
export class ImageStore {
  readonly images: ImageRef[] = [];
  /** What each zip path was stored as, so a picture used again skips the byte comparison. */
  private readonly byPath = new Map<string, ImageRef>();

  add(data: Uint8Array, path: string, alt: string, origin: { paragraph: number; relId: string }): ImageRef {
    const image =
      this.byPath.get(path) ??
      this.images.find((stored) => sameBytes(stored.data, data)) ??
      this.store(data, path, alt, origin);
    this.byPath.set(path, image);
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

export const isTablePicture = (html: string): boolean => html.includes("<img data-table=");

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Takes the centred paragraph imageHtml wrote for the picture at `href` out of the markup. */
export const removeImage = (html: string, href: string): string =>
  html.replace(
    new RegExp(`<p class="align-center"><img [^>]*src="\\.\\./${escapeRegExp(href)}"[^>]*/></p>\\n?`, "g"),
    "",
  );

/** Points imageHtml's markup at the pictures' new files, by old href, in one pass. */
export function renameImages(html: string, renames: Map<string, string>): string {
  if (!renames.size) return html;
  const hrefs = new RegExp(`src="\\.\\./(${[...renames.keys()].map(escapeRegExp).join("|")})"`, "g");
  return html.replace(hrefs, (_, href: string) => `src="../${renames.get(href)!}"`);
}
