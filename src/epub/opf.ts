import { escapeHtml } from "../text/html.js";
import type { EpubInput } from "../types.js";
import { chapterFile } from "./chapter.js";
import { coverHref } from "./cover.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The dc:identifier: the book's ISBN when it has one, which is stable across rebuilds,
 * else a random uuid. A uuid passed in is kept, even when its digits happen to number 10 or 13.
 */
export function urnFor(isbn: string | undefined): string {
  if (isbn && UUID.test(isbn)) return `urn:uuid:${isbn}`;
  const digits = isbn?.replace(/[^0-9Xx]/g, "") ?? "";
  if (/^(\d{9}[\dXx]|\d{13})$/.test(digits)) return `urn:isbn:${digits}`;
  return `urn:uuid:${crypto.randomUUID()}`;
}

// An XML ID cannot start with a digit, as 3ook-extra.css does.
const sheetId = (name: string): string => (/^[A-Za-z_]/.test(name) ? name : `css-${name}`);

// Image ids and paths may come from a caller of writeEpub.
const item = (id: string, href: string, mediaType: string, properties?: string): string =>
  `    <item id="${escapeHtml(id)}" href="${escapeHtml(href)}" media-type="${escapeHtml(mediaType)}"` +
  `${properties ? ` properties="${properties}"` : ""}/>\n`;

const itemref = (id: string): string => `    <itemref idref="${id}"/>\n`;

export interface OpfInput extends Omit<EpubInput, "houseAppendix"> {
  lang: string;
  identifier: string;
  modified: Date;
  sheetNames: string[];
}

export function contentOpf({ meta, lang, identifier, modified, sheetNames, chapters, images, cover, nav }: OpfInput): string {
  const manifest = [
    ...sheetNames.map((name) => item(sheetId(name), `Styles/${name}`, "text/css")),
    item("ncx", "ncx/toc.ncx", "application/x-dtbncx+xml"),
    item("nav", "Text/nav.xhtml", "application/xhtml+xml", "nav"),
    cover ? item("cover", "Text/cover.xhtml", "application/xhtml+xml", "svg") : "",
    ...chapters.map((_, i) => item(`chapter${i + 1}`, `Text/${chapterFile(i)}`, "application/xhtml+xml")),
    ...images.map((image) => item(image.id, image.href, image.mediaType)),
    cover ? item("cover-image", coverHref(cover), cover.mediaType, "cover-image") : "",
  ].join("");

  // Front matter goes before the 目錄, as in print.
  const pages = chapters.map((_, i) => `chapter${i + 1}`);
  const body = chapters.findIndex((chapter) => !chapter.isFrontMatter);
  const front = nav?.before ?? (body < 0 ? pages.length : body);
  const spine = [...(cover ? ["cover"] : []), ...pages.slice(0, front), "nav", ...pages.slice(front)]
    .map(itemref)
    .join("");

  const element = (name: string, value: string | undefined): string =>
    value ? `    <${name}>${escapeHtml(value)}</${name}>\n` : "";
  const metadata = [
    `    <dc:title id="main-title">${escapeHtml(meta.title)}</dc:title>\n`,
    element("dc:creator", meta.author),
    element("dc:publisher", meta.publisher),
    element("dc:date", meta.date),
    element("dc:description", meta.description),
    ...(meta.tags ?? []).map((tag) => element("dc:subject", tag)),
    element("dc:language", lang),
    `    <dc:identifier id="BookId">${escapeHtml(identifier)}</dc:identifier>\n`,
    `    <meta property="dcterms:modified">${modified.toISOString().replace(/\.\d+Z$/, "Z")}</meta>\n`,
    cover ? "    <meta name=\"cover\" content=\"cover-image\"/>\n" : "",
  ].join("");
  const guide = cover
    ? "  <guide>\n    <reference type=\"cover\" title=\"Cover\" href=\"Text/cover.xhtml\"/>\n  </guide>\n"
    : "";

  return `<?xml version="1.0" encoding="utf-8"?>
<package version="3.0" unique-identifier="BookId" xmlns="http://www.idpf.org/2007/opf">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
${metadata}  </metadata>
  <manifest>
${manifest}  </manifest>
  <spine toc="ncx">
${spine}  </spine>
${guide}</package>`;
}
