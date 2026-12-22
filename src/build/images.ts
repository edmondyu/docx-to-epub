import type { Element } from "@xmldom/xmldom";
import { contentElements } from "../docx/xml.js";
import type { DocxPackage, ImageRef } from "../types.js";
import { escapeHtml } from "./runs.js";

const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const VML = "urn:schemas-microsoft-com:vml";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";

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
    if (node.namespaceURI === WP && (node.localName === "inline" || node.localName === "anchor")) {
      const docPr = Array.from(node.childNodes).find((child) => (child as Element).localName === "docPr");
      return (docPr as Element | undefined)?.getAttribute("descr") ?? "";
    }
  }
  return "";
}

/** Every picture of a paragraph, DrawingML and VML, in document order. */
export function paragraphImages(p: Element, pkg: DocxPackage): ParagraphImage[] {
  const images: ParagraphImage[] = [];
  for (const element of contentElements(p)) {
    const relId =
      element.namespaceURI === A && element.localName === "blip"
        ? element.getAttributeNS(R, "embed")
        : element.namespaceURI === VML && element.localName === "imagedata"
          ? element.getAttributeNS(R, "id")
          : null;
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
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/** The book's images, each distinct file stored once. */
export class ImageStore {
  readonly images: ImageRef[] = [];

  add(data: Uint8Array, path: string, alt: string, origin: { paragraph: number; relId: string }): ImageRef {
    const found = this.images.find((image) => sameBytes(image.data, data));
    if (found) return found;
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
