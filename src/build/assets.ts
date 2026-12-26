import { exifTurn, turnCrop } from "../image/crop.js";
import { COVER_BOX, IMAGE_BOX, WORDS_BOX, UnsupportedImageError } from "../image/processor.js";
import { chapterMark, listLines } from "../report.js";
import type { BuildInput, Chapter, CoverImage, ImageProcessor, ImageRef, ReportItem } from "../types.js";
import { removeImage, renameImages } from "./images.js";

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
};

const isCoverType = (type: string): type is CoverImage["mediaType"] => type === "image/jpeg" || type === "image/png";
const COVER_MIN_SIDE = 1600;

/** A cover's type from its bytes, null when it is neither a JPEG nor a PNG. */
export function sniffCoverType(data: Uint8Array): CoverImage["mediaType"] | null {
  if (data[0] === 0xff && data[1] === 0xd8) return "image/jpeg";
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return "image/png";
  return null;
}

// By name as well, for a processor built against another copy of the package.
const isUnsupported = (error: unknown): boolean =>
  error instanceof Error && error.name === "UnsupportedImageError";

const LISTED_MAX = 100;

interface CroppedImage {
  data: Uint8Array;
  mediaType: string;
  /** "unsure" of one turned by its camera, which may be cropped either way up. */
  state: "cropped" | "unsure" | "whole";
}

/** The picture as Word crops it, or whole where it cannot be. */
async function cropImage({ data, mediaType, shown }: ImageRef, processor: ImageProcessor): Promise<CroppedImage> {
  const { crop, turn, isShaped } = shown ?? { turn: 0, isShaped: false };
  if (!crop) return { data, mediaType, state: isShaped ? "whole" : "cropped" };
  if (!processor.crop) return { data, mediaType, state: "whole" };
  const upright = exifTurn(data);
  const isTurned = upright !== 0 && upright === turn;
  const isSure = upright === 0 || isTurned;
  try {
    const cropped = await processor.crop(data, isTurned ? turnCrop(crop, turn) : crop);
    return { data: cropped, mediaType: "image/png", state: isShaped ? "whole" : isSure ? "cropped" : "unsure" };
  } catch (error) {
    if (!isUnsupported(error)) throw error;
    return { data, mediaType, state: "whole" };
  }
}

/** Where each picture first stands, as an author would look it up. */
function picturePlaces(chapters: Chapter[]): Map<string, string> {
  const places = new Map<string, string>();
  for (const { title, html } of chapters) {
    [...html.matchAll(/<img\b[^>]*\bsrc="\.\.\/([^"]*)"/g)].forEach(([, href], i) => {
      if (!places.has(href!)) places.set(href!, `${chapterMark(title)}第 ${i + 1} 幅圖`);
    });
  }
  return places;
}

const cropItem = (code: string, message: string, images: ImageRef[], places: Map<string, string>): ReportItem[] =>
  images.length
    ? [{ level: "yellow", code, message, paragraph: images[0]!.paragraph, detail: listLines(images.map(({ href, alt }) => `${places.get(href) ?? ""}${alt && `：${alt}`}`), LISTED_MAX, "幅") }]
    : [];

/**
 * Crops every picture as Word does and fits it to the illustration box, storing it under the media type fit returns.
 * A picture that cannot be decoded is left out with its markup, while its paragraph text stays.
 */
export async function processImages(
  chapters: Chapter[],
  images: ImageRef[],
  processor: ImageProcessor,
): Promise<{ images: ImageRef[]; report: ReportItem[] }> {
  const kept: ImageRef[] = [];
  const report: ReportItem[] = [];
  const renames = new Map<string, string>();
  const places = picturePlaces(chapters);
  const whole: ImageRef[] = [];
  const unsure: ImageRef[] = [];
  for (const image of images) {
    if (image.isTable) {
      kept.push(image);
      continue;
    }
    let fitted: { data: Uint8Array; mediaType: string };
    try {
      const { data, mediaType, state } = await cropImage(image, processor);
      fitted = await processor.fit(data, mediaType, image.hasWords ? WORDS_BOX : IMAGE_BOX);
      if (state === "whole") whole.push(image);
      if (state === "unsure") unsure.push(image);
    } catch (error) {
      if (!isUnsupported(error)) throw error;
      report.push({
        level: "red",
        code: "image-unsupported",
        message: "Word 內有圖片無法讀取，請改用 JPEG 或 PNG 重新插入",
        paragraph: image.paragraph,
        detail: image.relId,
      });
      for (const chapter of chapters) chapter.html = removeImage(chapter.html, image.href);
      continue;
    }
    const extension = EXTENSIONS[fitted.mediaType] ?? /\.[^.]+$/.exec(image.href)![0];
    const href = `Images/${image.id}${extension}`;
    if (href !== image.href) renames.set(image.href, href);
    kept.push({ ...image, shown: undefined, href, data: fitted.data, mediaType: fitted.mediaType });
  }
  for (const chapter of chapters) chapter.html = renameImages(chapter.html, renames);
  report.push(
    ...cropItem("image-not-cropped", `有 ${whole.length} 幅圖片未能照 Word 的裁切輸出，裁走的部分會重新出現；請先用圖片軟件裁好，再插入 Word`, whole, places),
    ...cropItem("image-crop-unsure", `有 ${unsure.length} 幅相片在 Word 內裁切過，又帶有相機的方向記錄，請核對裁切後的樣子`, unsure, places),
  );
  return { images: kept, report };
}

/**
 * The cover as stored: a JPEG in sRGB, so a CMYK or Adobe RGB file keeps its colours,
 * or a PNG, its long edge capped like the Python's.
 * Its resolution is judged on the file given, before the cap.
 */
export async function processCover(
  cover: BuildInput["cover"],
  processor: ImageProcessor,
): Promise<{ cover?: CoverImage; report: ReportItem[] }> {
  const report: ReportItem[] = [];
  if (!cover) {
    report.push({ level: "red", code: "cover-missing", message: "沒有封面，請上傳封面圖片" });
    return { report };
  }
  try {
    // The bytes decide, not the type given, as a processor may well decode a GIF or WebP.
    const sniffed = sniffCoverType(cover.data);
    if (!sniffed) throw new UnsupportedImageError();
    const source = await processor.size(cover.data);
    if (Math.min(source.width, source.height) < COVER_MIN_SIDE) {
      report.push({
        level: "yellow",
        code: "cover-low-resolution",
        message: `封面解像度偏低，短邊不足 ${COVER_MIN_SIDE} px`,
        detail: `${source.width} × ${source.height}`,
      });
    }
    let { data } = cover;
    let mediaType: string = sniffed;
    if (mediaType === "image/jpeg") {
      const srgb = await processor.toSrgbJpeg(data);
      if (srgb.changed) {
        report.push({
          level: "yellow",
          code: "cover-reencoded",
          message: "封面已轉為 sRGB JPEG，請確認顏色",
        });
      }
      data = srgb.data;
    }
    ({ data, mediaType } = await processor.fit(data, mediaType, COVER_BOX));
    let stored: CoverImage["mediaType"] = "image/jpeg";
    if (isCoverType(mediaType)) stored = mediaType;
    else ({ data } = await processor.toSrgbJpeg(data));
    const { width, height } = await processor.size(data);
    return { cover: { data, mediaType: stored, width, height }, report };
  } catch (error) {
    if (!isUnsupported(error)) throw error;
    report.push({
      level: "red",
      code: "cover-unsupported",
      message: "封面圖片無法讀取，請改用 JPEG 或 PNG",
    });
    return { report };
  }
}
