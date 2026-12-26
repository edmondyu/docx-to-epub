import { buildWith } from "./build.js";
import { browserImageProcessor } from "./image/browser.js";
import type { BuildInput, BuildResult } from "./types.js";

export { VERSION } from "./version.js";
export { analyze } from "./analyze.js";
export { captureTables } from "./tables/capture.js";
export type { CapturedTable, TableCapture, TablePicture, TableProblem } from "./tables/capture.js";
export type { Difference as TableDifference } from "./tables/locate.js";
export { pdfPictures, throughLetters } from "./tables/pictures.js";
export type { PdfPage, PdfPictures, PdfSource, PdfText, Raster } from "./tables/pdf.js";
export { mergeDocx } from "./merge.js";
export { planMerge } from "./merge-plan.js";
export type { MergeFile, MergePart, MergePlan } from "./types.js";
export type { AnalyzeResult, ParaInfo, ReportItem } from "./types.js";
export { applyHouseTypo, auditHouseTypo, fixEllipsis } from "./text/typo.js";
export { normalizeDashes, panguBoundary, panguSpace } from "./text/pangu.js";
export { autolink } from "./text/autolink.js";
export { COVER_BOX, IMAGE_BOX, UnsupportedImageError } from "./image/processor.js";
export type {
  DashMode,
  HouseTypoIssue,
  HouseTypoResult,
  ImageBox,
  ImageProcessor,
  PanguOptions,
} from "./types.js";
export { browserImageProcessor };
export { urnFor, writeEpub } from "./epub/zip.js";
export type { BookMeta, CoverImage, EpubInput } from "./types.js";
export { checkConservation } from "./conservation/index.js";
export type { ConservationFinding, ConservationOptions, ConservationResult, LinesLeftOut } from "./types.js";
export type { BlankLines, BuildInput, BuildOptions, BuildResult, ContentsPage, OutlineEntry, PageBreak, PageBreakMode, PossibleCaption, RowsProblem, StructureLabel, TableInfo, TableShown, TypedMark, TypedNote, TypedNotes } from "./types.js";

/** Builds the EPUB and its report, with images processed on a canvas unless `images` is given. */
export const build = (input: BuildInput): Promise<BuildResult> =>
  buildWith(input, input.images ?? browserImageProcessor);
