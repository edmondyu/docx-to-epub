import { COVER_BOX, IMAGE_BOX, UnsupportedImageError } from "../image/processor.js";
import type { BuildInput, Chapter, CoverImage, ImageProcessor, ImageRef, ReportItem } from "../types.js";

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

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The centred paragraph imageHtml writes for a picture. */
const pictureParagraph = (href: string): RegExp =>
  new RegExp(`<p class="align-center"><img [^>]*src="\\.\\./${escapeRegExp(href)}"[^>]*/></p>\\n?`, "g");

/**
 * Fits every picture to the illustration box, storing it under the media type fit returns.
 * A picture that cannot be decoded is left out with its markup, while its paragraph text stays.
 */
export async function processImages(
  chapters: Chapter[],
  images: ImageRef[],
  processor: ImageProcessor,
): Promise<{ images: ImageRef[]; report: ReportItem[] }> {
  const kept: ImageRef[] = [];
  const report: ReportItem[] = [];
  for (const image of images) {
    let fitted: { data: Uint8Array; mediaType: string };
    try {
      fitted = await processor.fit(image.data, image.mediaType, IMAGE_BOX);
    } catch (error) {
      if (!isUnsupported(error)) throw error;
      report.push({
        level: "red",
        code: "image-unsupported",
        message: "Word 內有圖片無法讀取，請改用 JPEG 或 PNG 重新插入",
        paragraph: image.paragraph,
        detail: image.relId,
      });
      for (const chapter of chapters) chapter.html = chapter.html.replace(pictureParagraph(image.href), "");
      continue;
    }
    const extension = EXTENSIONS[fitted.mediaType] ?? /\.[^.]+$/.exec(image.href)![0];
    const href = `Images/${image.id}${extension}`;
    if (href !== image.href) {
      for (const chapter of chapters) chapter.html = chapter.html.replaceAll(`src="../${image.href}"`, `src="../${href}"`);
    }
    kept.push({ ...image, href, data: fitted.data, mediaType: fitted.mediaType });
  }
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
