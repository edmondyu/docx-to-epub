import { encodePng } from "../tables/png.js";
import type { PdfPictures, PdfSource, Raster } from "../tables/pdf.js";
import { IMAGE_BOX } from "../image/processor.js";
import type { ImageProcessor, ImageRef, ReportItem } from "../types.js";
import { fromPdf, overlap, shifted } from "./layout.js";
import type { IdmlBook } from "./read.js";
import type { Box } from "./types.js";

/** Pixels to the point, 432 to the inch, past which a page takes too much memory to draw. */
const SCALE_MAX = 6;
const SCALE_MIN = 1.5;
/** 150 pixels to the inch. */
const SCALE_LOW = 150 / 72;
const EDGE_LOW = 600;

/** What of a box is on the raster, which may be nothing. */
export const cropped = ({ data, width, height }: Raster, box: Box): Raster => {
  const within = (value: number, most: number): number => Math.min(most, Math.max(0, Math.round(value)));
  const [x0, y0, x1, y1] = [within(box.x0, width), within(box.y0, height), within(box.x1, width), within(box.y1, height)];
  if (x1 <= x0 || y1 <= y0) return { data: new Uint8ClampedArray(0), width: 0, height: 0 };
  const out = new Uint8ClampedArray((x1 - x0) * (y1 - y0) * 4);
  for (let y = y0; y < y1; y += 1) out.set(data.subarray((y * width + x0) * 4, (y * width + x1) * 4), (y - y0) * (x1 - x0) * 4);
  return { data: out, width: x1 - x0, height: y1 - y0 };
};

const PAPER = 250;

/** Without the bare paper around what is drawn. */
function tightened(picture: Raster): Raster {
  const { data, width, height } = picture;
  let [x0, y0, x1, y1] = [width, height, 0, 0];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i]! >= PAPER && data[i + 1]! >= PAPER && data[i + 2]! >= PAPER) continue;
      if (x < x0) x0 = x;
      if (x >= x1) x1 = x + 1;
      if (y < y0) y0 = y;
      y1 = y + 1;
    }
  }
  if (x1 <= x0) return picture;
  // A code to scan needs the white around it.
  const margin = isBlackOnWhite(picture) ? Math.round(Math.max(x1 - x0, y1 - y0) * QUIET) : 0;
  return cropped(picture, { x0: Math.max(0, x0 - margin), y0: Math.max(0, y0 - margin), x1: Math.min(width, x1 + margin), y1: Math.min(height, y1 + margin) });
}

/** The white kept around a picture in black on white, to its longer side. */
const QUIET = 0.1;

/** Whether it is all black and white with much of both, as a QR code or a bar code. */
function isBlackOnWhite({ data }: Raster): boolean {
  let [black, white] = [0, 0];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i]! < 70 && data[i + 1]! < 70 && data[i + 2]! < 70) black += 1;
    else if (data[i]! > 225 && data[i + 1]! > 225 && data[i + 2]! > 225) white += 1;
  }
  const all = data.length / 4;
  return black > all * 0.2 && white > all * 0.2 && black + white > all * 0.8;
}

/** The most a grey drawn from black ink strays from grey, which no eye takes for a colour. */
const TINT = 14;
const TINTED_SHARE = 0.001;

/** In pure greys when it is black and white, since black ink alone is drawn with a cast of its own. */
function untinted(picture: Raster): Raster {
  const { data } = picture;
  let coloured = 0;
  for (let i = 0; i < data.length; i += 4) if (Math.max(data[i]!, data[i + 1]!, data[i + 2]!) - Math.min(data[i]!, data[i + 1]!, data[i + 2]!) > TINT) coloured += 1;
  if (coloured > (data.length / 4) * TINTED_SHARE) return picture;
  const out = new Uint8ClampedArray(data);
  for (let i = 0; i < out.length; i += 4) out[i] = out[i + 1] = out[i + 2] = Math.round(0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!);
  return { ...picture, data: out };
}

/** Whether nothing but one colour is there. */
const isBlank = ({ data }: Raster): boolean => {
  for (let i = 4; i < data.length; i += 1) if (Math.abs(data[i]! - data[i % 4]!) > 6) return false;
  return true;
};

/** Draws a page once for all that is cut out of it at one scale, and keeps one at a time, as each takes much memory. */
function drawer(pdf: PdfSource): (number: number, scale: number, without?: Without) => Promise<Raster> {
  let last: { key: string; raster?: Raster } = { key: "" };
  return async (number, scale, without) => {
    const key = `${number}@${scale}@${without}`;
    if (last.key !== key) last = { key };
    return (last.raster ??= await (without ? pdf.renderWithout!(number, scale, without) : pdf.render(number, scale)));
  };
}

export type Without = Parameters<NonNullable<PdfSource["renderWithout"]>>[2];

export interface Cut {
  /** A JPEG, null when nothing is printed there. */
  data: Uint8Array | null;
  /** The size in pixels the PDF has the picture in, when that is too few. */
  low: string | null;
}

/** What was cut out of a book, kept however often it is built, as that takes longest and no choice changes it. */
const cuts = new WeakMap<IdmlBook, Map<string, Promise<Cut>>>();

/** Cuts what is in a box, from the top left of the PDF's page, out of the page as it is drawn, or gives what was cut before. */
export function cutter(book: IdmlBook, pdf: PdfSource, processor: ImageProcessor): (number: number, box: Box, without?: Without) => Promise<Cut> {
  const known = cuts.get(book) ?? new Map<string, Promise<Cut>>();
  cuts.set(book, known);
  const cut = pageCutter(book, pdf, processor);
  return (number, box, without) => {
    const key = [number, box.x0, box.y0, box.x1, box.y1, without].join();
    const made = known.get(key) ?? cut(number, box, without);
    known.set(key, made);
    made.catch(() => known.delete(key));
    return made;
  };
}

function pageCutter({ print }: IdmlBook, pdf: PdfSource, processor: ImageProcessor): (number: number, box: Box, without?: Without) => Promise<Cut> {
  const draw = drawer(pdf);
  let known: { number: number; found?: PdfPictures; view: number[] } = { number: 0, view: [] };
  return async (number, box, without) => {
    const [width, height] = [box.x1 - box.x0, box.y1 - box.y0];
    if (known.number !== number) known = { number, found: await pdf.pictures?.(number), view: print.find((one) => one.number === number)!.view };
    const own = resolution(known.found, known.view, box);
    const scale = Math.min(SCALE_MAX, IMAGE_BOX.maxWidth / width, IMAGE_BOX.maxHeight / height, Math.max(SCALE_MIN, own ?? Infinity));
    const at = { x0: box.x0 * scale, y0: box.y0 * scale, x1: box.x1 * scale, y1: box.y1 * scale };
    const picture = tightened(cropped(await draw(number, scale, without), at));
    if (!picture.data.length || isBlank(picture)) return { data: null, low: null };
    const { data } = await processor.toSrgbJpeg(await encodePng(untinted(picture)));
    const isLow = own !== null && (own < SCALE_LOW || Math.max(width, height) * own < EDGE_LOW);
    return { data, low: isLow ? `${Math.round(width * own)} × ${Math.round(height * own)}` : null };
  };
}

/** The `at`th picture of the book, counted from 1, as a file of the EPUB. */
export function pictureFile(at: number, data: Uint8Array, alt = ""): ImageRef {
  const id = `image_${String(at).padStart(3, "0")}`;
  return { id, href: `Images/${id}.jpg`, data, mediaType: "image/jpeg", alt };
}

/**
 * Cuts the pictures out of the PDF as it draws them, never the files inside it,
 * which may be cropped, masked, sliced or in the colours of print.
 */
export async function capturePictures(book: IdmlBook, pdf: PdfSource, processor: ImageProcessor, onPicture?: (done: number, total: number) => void): Promise<{ images: Map<string, ImageRef>; report: ReportItem[] }> {
  const images = new Map<string, ImageRef>();
  const low: { number: number; size: string }[] = [];
  const failed: number[] = [];
  const cut = pageCutter(book, pdf, processor);
  let done = 0;
  for (const [id, graphic] of [...book.pictures].sort(([, a], [, b]) => a.page - b.page)) {
    onPicture?.(done += 1, book.pictures.size);
    const page = book.print[graphic.page + book.match.offset]!;
    const { data, low: size } = await cut(page.number, shifted(graphic.box, page.left, page.top));
    if (!data) {
      failed.push(page.number);
      continue;
    }
    if (size) low.push({ number: page.number, size });
    images.set(id, pictureFile(images.size + 1, data));
  }
  const report: ReportItem[] = [];
  if (low.length) {
    report.push({
      level: "yellow", code: "picture-low-resolution", message: `有 ${low.length} 張圖片解像度偏低，放大會不清晰；如有原圖，請更換`,
      detail: low.map(({ number, size }) => `PDF 第 ${number} 頁：${size}`).join("\n"), pages: low.map(({ number }) => number),
    });
  }
  if (failed.length) {
    report.push({ level: "yellow", code: "picture-blank", message: `有 ${failed.length} 張圖片在 PDF 的位置是空白，沒有放入 EPUB，請核對`, detail: failed.map((number) => `PDF 第 ${number} 頁`).join("\n"), pages: failed });
  }
  return { images, report };
}

/** The fewer of an image's pixels to the point across and down; it may lie turned on the page, which its shape tells. */
function density([across, down]: number[], width: number, height: number): number {
  const ways = [[across! / width, down! / height], [down! / width, across! / height]];
  const unevenness = ([a, b]: number[]): number => Math.abs(Math.log(a! / b!));
  return Math.min(...ways.sort((a, b) => unevenness(a) - unevenness(b))[0]!);
}

/** The pixels to the point of the largest picture the PDF has there, null for a drawing or when not known. */
function resolution(found: PdfPictures | undefined, view: number[], box: Box): number | null {
  if (!found?.sizes) return null;
  let best: { share: number; scale: number } | null = null;
  found.images.forEach((image, i) => {
    const size = found.sizes![i];
    if (!size) return;
    const own = fromPdf(image, view);
    const share = overlap(own, box);
    if (share > 0 && (!best || share > best.share)) best = { share, scale: density(size, own.x1 - own.x0, own.y1 - own.y0) };
  });
  return (best as { scale: number } | null)?.scale ?? null;
}
