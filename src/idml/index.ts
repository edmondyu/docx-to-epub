import { browserImageProcessor } from "../image/browser.js";
import type { ImageProcessor } from "../types.js";
import type { PdfSource } from "../tables/pdf.js";
import { encodePng } from "../tables/png.js";
import type { PictureItem } from "../rules/pictures.js";
import { buildIdmlWith, type IdmlBuildInput, type IdmlBuildResult } from "./build.js";
import { candidatesOn, firstLike } from "./alike.js";
import type { PageCandidates } from "./candidates.js";
import { judgeItems } from "./judge.js";
import { pageOfNameless, type NamelessPicture, type PageToDescribe } from "./nameless.js";
import { judgedScale, numberedPage } from "./numbered.js";
import type { IdmlBook } from "./read.js";

export { joinIdml } from "./join.js";
export { comparePair, pagesOfFiles } from "./files.js";
export type { BookFile, FilePair } from "./files.js";
export { readIdml } from "./read.js";
export type { BookPara, IdmlBook, ReadInput } from "./read.js";
export type { IdmlBuildInput, IdmlBuildResult } from "./build.js";
export type { IdmlOptions } from "./chapters.js";
export { imprintOf, type Named } from "./imprint.js";
export { JACKET_KINDS, type JacketKind, type JacketText } from "./jacket.js";
export { hasChapterSequence, titleInfos } from "./headings.js";
export type { IdmlLabel, Level } from "./headings.js";
export type { BookPart, TitleGroup } from "./title-groups.js";
export type { PossibleTitles } from "./possible.js";
export { descriptionsIn, type NamelessPicture, type PageToDescribe, type PictureDescription } from "./nameless.js";
export { pagesToJudge } from "./candidates.js";
export type { PageCandidates } from "./candidates.js";
export type { JudgedPage } from "./plates.js";
export type { PictureItem, PictureJudgement } from "../rules/pictures.js";
export type { PictureDescriptions } from "../rules/descriptions.js";
export { IdmlError } from "./package.js";
export type { SkippedPicture } from "./pictures.js";
export type { LeftOut } from "./types.js";
export { VERSION } from "../version.js";
export { browserImageProcessor } from "../image/browser.js";
export { pdfPictures, throughLetters } from "../tables/pictures.js";
export { pdfTrims } from "../tables/trims.js";
export type { PdfPage, PdfPictures, PdfSource, PdfText, Raster } from "../tables/pdf.js";
export type { BlankLines, BookMeta, CoverImage, ImageProcessor, OutlineEntry, ParaInfo, ReportItem, StructureLabel } from "../types.js";

/** A page to show a model, by the prompt and `pictureContents` of the rules; `page` goes back into the build with its reply. */
export interface PageToJudge {
  page: PageCandidates;
  items: PictureItem[];
  /** The page with a number on each candidate, as a JPEG. */
  image: Uint8Array;
}

/** Makes ready one of `pagesToJudge`, null when nothing on it is in question, or an earlier one has the same pictures, whose reply the build takes for both. */
export async function pageToJudge({ book, pdf, number, images = browserImageProcessor }: { book: IdmlBook; pdf: PdfSource; number: number; images?: ImageProcessor }): Promise<PageToJudge | null> {
  const page = await candidatesOn(book, pdf, number);
  if (page.candidates.every(({ kind, isTaken }) => kind === "text" || isTaken) || (await firstLike(book, pdf, number))) return null;
  const scale = judgedScale(page);
  const { data } = await images.toSrgbJpeg(await encodePng(numberedPage(await pdf.render(number, scale), page, scale)));
  return { page, items: judgeItems(page), image: data };
}

/** Makes ready a page for a model to say what those of `IdmlBuildResult.nameless` on it show; `descriptionsIn` reads the reply. */
export const pageToDescribe = ({ images = browserImageProcessor, ...input }: { book: IdmlBook; pdf: PdfSource; number: number; pictures: Pick<NamelessPicture, "id" | "number" | "box">[]; images?: ImageProcessor }): Promise<PageToDescribe | null> =>
  pageOfNameless({ ...input, images });

/** Builds the EPUB of a book read by `readIdml`, with images processed on a canvas unless `images` is given. */
export const buildIdml = (input: IdmlBuildInput & { images?: ImageProcessor }): Promise<IdmlBuildResult> =>
  buildIdmlWith(input, input.images ?? browserImageProcessor);
