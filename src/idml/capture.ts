import { encodePng } from "../tables/png.js";
import type { PdfPictures, PdfSource, Raster } from "../tables/pdf.js";
import { IMAGE_BOX } from "../image/processor.js";
import type { ImageProcessor, ImageRef, ReportItem } from "../types.js";
import { overlap } from "./layout.js";
import type { PrintedPage } from "./print.js";
import type { IdmlBook } from "./read.js";
import type { Box, Graphic } from "./types.js";

/** Pixels to the point, 432 to the inch, past which a page takes too much memory to draw. */
const SCALE_MAX = 6;
const SCALE_MIN = 1.5;
/** 150 pixels to the inch. */
const SCALE_LOW = 150 / 72;
const EDGE_LOW = 600;

const cropped = ({ data, width, height }: Raster, box: Box): Raster => {
  const [x0, y0] = [Math.max(0, Math.round(box.x0)), Math.max(0, Math.round(box.y0))];
  const [x1, y1] = [Math.min(width, Math.round(box.x1)), Math.min(height, Math.round(box.y1))];
  const out = new Uint8ClampedArray(Math.max(0, x1 - x0) * Math.max(0, y1 - y0) * 4);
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
function drawer(pdf: PdfSource): PdfSource["render"] {
  let last: { key: string; raster?: Raster } = { key: "" };
  return async (number, scale) => {
    const key = `${number}@${scale}`;
    if (last.key !== key) last = { key };
    return (last.raster ??= await pdf.render(number, scale));
  };
}

/**
 * Cuts the pictures out of the PDF as it draws them, never the files inside it,
 * which may be cropped, masked, sliced or in the colours of print.
 */
export async function capturePictures(book: IdmlBook, pdf: PdfSource, processor: ImageProcessor, onPicture?: (done: number, total: number) => void): Promise<{ images: Map<string, ImageRef>; report: ReportItem[] }> {
  const images = new Map<string, ImageRef>();
  const low: { number: number; size: string }[] = [];
  const failed: number[] = [];
  const draw = drawer(pdf);
  let found: { number: number; pictures?: PdfPictures } = { number: 0 };
  let done = 0;
  for (const [id, graphic] of [...book.pictures].sort(([, a], [, b]) => a.page - b.page)) {
    onPicture?.(done += 1, book.pictures.size);
    const page = book.print[graphic.page + book.match.offset]!;
    const { box } = graphic;
    const [width, height] = [box.x1 - box.x0, box.y1 - box.y0];
    if (found.number !== page.number) found = { number: page.number, pictures: await pdf.pictures?.(page.number) };
    const own = resolution(found.pictures, page, graphic);
    const scale = Math.min(SCALE_MAX, IMAGE_BOX.maxWidth / width, IMAGE_BOX.maxHeight / height, Math.max(SCALE_MIN, own ?? Infinity));
    const at = { x0: (page.left + box.x0) * scale, y0: (page.top + box.y0) * scale, x1: (page.left + box.x1) * scale, y1: (page.top + box.y1) * scale };
    const picture = tightened(cropped(await draw(page.number, scale), at));
    if (!picture.data.length || isBlank(picture)) {
      failed.push(page.number);
      continue;
    }
    if (own !== null && (own < SCALE_LOW || Math.max(width, height) * own < EDGE_LOW)) low.push({ number: page.number, size: `${Math.round(width * own)} × ${Math.round(height * own)}` });
    const { data } = await processor.toSrgbJpeg(await encodePng(untinted(picture)));
    const name = `image_${String(images.size + 1).padStart(3, "0")}`;
    images.set(id, { id: name, href: `Images/${name}.jpg`, data, mediaType: "image/jpeg", alt: "" });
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
function resolution(found: PdfPictures | undefined, page: PrintedPage, { box }: Graphic): number | null {
  const { view } = page;
  if (!found?.sizes) return null;
  let best: { share: number; scale: number } | null = null;
  found.images.forEach(([x0, y0, x1, y1], i) => {
    const size = found.sizes![i];
    if (!size) return;
    const own = { x0: x0! - view[0]! - page.left, y0: view[3]! - y1! - page.top, x1: x1! - view[0]! - page.left, y1: view[3]! - y0! - page.top };
    const share = overlap(own, box);
    if (share > 0 && (!best || share > best.share)) best = { share, scale: density(size, x1! - x0!, y1! - y0!) };
  });
  return (best as { scale: number } | null)?.scale ?? null;
}
