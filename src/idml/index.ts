import { browserImageProcessor } from "../image/browser.js";
import type { ImageProcessor } from "../types.js";
import { buildIdmlWith, type IdmlBuildInput, type IdmlBuildResult } from "./build.js";

export { readIdml } from "./read.js";
export type { BookPara, IdmlBook, ReadInput } from "./read.js";
export type { IdmlBuildInput, IdmlBuildResult } from "./build.js";
export type { IdmlOptions } from "./chapters.js";
export { hasChapterSequence, titleInfos } from "./headings.js";
export { IdmlError } from "./package.js";
export type { SkippedPicture } from "./pictures.js";
export type { LeftOut } from "./types.js";
export { VERSION } from "../version.js";
export { browserImageProcessor } from "../image/browser.js";
export { pdfPictures } from "../tables/pictures.js";
export { pdfTrims } from "../tables/trims.js";
export type { PdfPage, PdfPictures, PdfSource, PdfText, Raster } from "../tables/pdf.js";
export type { BlankLines, BookMeta, CoverImage, ImageProcessor, OutlineEntry, ParaInfo, ReportItem, StructureLabel } from "../types.js";

/** Builds the EPUB of a book read by `readIdml`, with images processed on a canvas unless `images` is given. */
export const buildIdml = (input: IdmlBuildInput & { images?: ImageProcessor }): Promise<IdmlBuildResult> =>
  buildIdmlWith(input, input.images ?? browserImageProcessor);
