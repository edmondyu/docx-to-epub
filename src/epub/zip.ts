import JSZip from "jszip";
import type { EpubInput } from "../types.js";
import { chapterFile, chapterXhtml } from "./chapter.js";
import { coverHref, coverXhtml } from "./cover.js";
import { styleSheets } from "./css.js";
import { navXhtml, tocEntries } from "./nav.js";
import { tocNcx } from "./ncx.js";
import { contentOpf, urnFor } from "./opf.js";

export { urnFor };

const DEFAULT_LANG = "zh-TW";

// A fixed date for every entry, so the same book zips to the same bytes.
const ENTRY_DATE = new Date(Date.UTC(2000, 0, 1));

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

/** Packages the chapters and images into an EPUB 3. Text passes are the caller's to run first. */
export async function writeEpub(input: EpubInput): Promise<Uint8Array> {
  const { meta, chapters, images, cover } = input;
  const lang = meta.lang || DEFAULT_LANG;
  const identifier = urnFor(meta.isbn);
  const sheets = styleSheets(input.houseAppendix);
  const toc = tocEntries(chapters);

  const zip = new JSZip();
  const add = (path: string, data: string | Uint8Array, compression: "STORE" | "DEFLATE" = "DEFLATE"): void => {
    zip.file(path, data, { compression, date: ENTRY_DATE, createFolders: false });
  };
  // The mimetype goes first and uncompressed, so readers can sniff it.
  add("mimetype", "application/epub+zip", "STORE");
  add("META-INF/container.xml", CONTAINER_XML);
  for (const [name, css] of sheets) add(`OEBPS/Styles/${name}`, css);
  for (const image of images) add(`OEBPS/${image.href}`, image.data);
  if (cover) {
    add(`OEBPS/${coverHref(cover)}`, cover.data);
    add("OEBPS/Text/cover.xhtml", coverXhtml(meta.title, lang, cover));
  }
  chapters.forEach((chapter, i) => add(`OEBPS/Text/${chapterFile(i)}`, chapterXhtml(chapter, lang, meta.title)));
  add("OEBPS/Text/nav.xhtml", navXhtml(toc, lang, input.nav?.name));
  const sheetNames = sheets.map(([name]) => name);
  add("OEBPS/content.opf", contentOpf({ ...input, lang, identifier, modified: new Date(), sheetNames }));
  add("OEBPS/ncx/toc.ncx", tocNcx(meta.title, toc, identifier));

  return zip.generateAsync({ type: "uint8array" });
}
