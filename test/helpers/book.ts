import JSZip from "jszip";
import { buildChapters, type ChaptersOptions } from "../../src/build/chapters.js";
import { openDocx } from "../../src/docx/package.js";
import { writeEpub } from "../../src/epub/zip.js";
import type { Chapter, ChaptersResult, ImageRef } from "../../src/types.js";
import { makeDocx, type DocSpec, type ParaSpec } from "./make-docx.js";

export const chapter = (title: string, extra: Partial<Chapter> = {}): Chapter => ({
  title,
  level: 1,
  html: `<h1>${title}</h1>\n<p>正文</p>`,
  hidden: false,
  subnav: [],
  nav: true,
  isFrontMatter: false,
  pageClass: "main",
  ...extra,
});

export const image = (data: Uint8Array): ImageRef => ({
  id: "image_001",
  href: "Images/image_001.png",
  data,
  mediaType: "image/png",
  alt: "插圖",
});

export async function unzip(epub: Uint8Array): Promise<(path: string) => Promise<string>> {
  const zip = await JSZip.loadAsync(epub);
  return async (path) => {
    const file = zip.file(path);
    if (!file) throw new Error(`${path} is not in the EPUB`);
    return file.async("string");
  };
}

/** buildChapters on a document made from `spec`, titled 測試書 and split at Heading 1 unless `opts` says otherwise. */
export async function buildBook(spec: DocSpec | ParaSpec[], opts: Partial<ChaptersOptions> = {}): Promise<ChaptersResult> {
  const pkg = await openDocx(await makeDocx(Array.isArray(spec) ? { paragraphs: spec } : spec));
  const splitLevel = opts.splitLevel ?? 1;
  return buildChapters(pkg, { bookTitle: "測試書", ...opts, splitLevel, navLevel: opts.navLevel ?? splitLevel });
}

/** The EPUB the builder makes of a docx, with no text passes, after `mutate` has had its way with the chapters. */
export async function epubOf(
  docx: Uint8Array,
  { mutate, title = "測試書", author = "某人" }: { mutate?: (chapters: Chapter[]) => void; title?: string; author?: string } = {},
): Promise<Uint8Array> {
  const { chapters, images } = buildChapters(await openDocx(docx), { bookTitle: title, splitLevel: 1, navLevel: 1 });
  mutate?.(chapters);
  return writeEpub({ meta: { title, author }, chapters, images, houseAppendix: "" });
}
