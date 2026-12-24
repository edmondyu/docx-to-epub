import { stripTags, unescapeHtml } from "../text/html.js";
import { isTablePicture } from "./images.js";
import { isPageBreakMark } from "./page-breaks.js";

/** A chapter while it is built: its markup is a list of parts, each one or more lines. */
export interface Page {
  title: string;
  /** Whether the page has no heading of its own, so `title` is yet to be found. */
  untitled: boolean;
  level: 1 | 2 | 3;
  nav: boolean;
  isFrontMatter: boolean;
  parts: string[];
  subnav: { id: string; title: string; level: number }[];
  hidden: boolean;
  pageClass: "main" | "photo";
}

export const IMG_P = /^<p[^>]*>\s*(?:<a[^>]*>\s*)?<img\b[^>]*\/?>\s*(?:<\/a>\s*)?<\/p>$/;
const HIDDEN = /^<(?:h[1-6]|p)\b[^>]*\bclass="[^"]*\bdisplaynone\b[^"]*"[^>]*>/;
export const CAPTION = /^<p\b[^>]*\bclass="[^"]*\bcaption\b[^"]*"/;
const BARE_DIV = /^<\/?div\b[^>]*>$/;
const HEADING = /^<(h[1-4])\b([^>]*)>/;
const ALT = /<img\b[^>]*\balt="([^"]*)"/g;

const lines = (page: Page): string[] =>
  page.parts.flatMap((part) => part.split("\n")).map((line) => line.trim()).filter((line) => line && !isPageBreakMark(line));

/** Adds displaynone to a heading line, null when the line is no visible heading. */
function hiddenHeading(line: string): string | null {
  const m = HEADING.exec(line);
  if (!m || /\bdisplaynone\b/.test(m[2]!)) return null;
  const attrs = /\bclass="/.test(m[2]!)
    ? m[2]!.replace(/\bclass="([^"]*)"/, "class=\"$1 displaynone\"")
    : `${m[2]} class="displaynone"`;
  return `<${m[1]}${attrs}>${line.slice(m[0].length)}`;
}

/** Hides the last heading of the page, which stays in the table of contents. */
export function hideLastHeading(page: Page): void {
  for (let i = page.parts.length - 1; i >= 0; i--) {
    const hidden = hiddenHeading(page.parts[i]!);
    if (hidden === null) continue;
    page.parts[i] = hidden;
    page.hidden = true;
    return;
  }
}

/** Whether the plate's alt text repeats most of the heading, compared on bare characters. */
function altCarries(head: string, alt: string): boolean {
  const bare = (s: string): Set<string> => new Set(s.match(/[0-9A-Za-z\u3400-\u9fff]/g) ?? []);
  const h = bare(head);
  const a = bare(alt);
  return h.size > 0 && [...h].filter((c) => a.has(c)).length >= 0.6 * h.size;
}

/**
 * Hides the heading of a plate page, one holding only its heading and pictures whose alt carries the title.
 * The fallback when the document has no [hide-title] marker;
 * a decorative picture leaves the title visible, since the title would be nowhere else.
 */
export function hideDividerHeadings(pages: Page[]): void {
  for (const page of pages) {
    const all = lines(page);
    if (!all.some((line) => line.includes("<img")) || all.some(isTablePicture)) continue;
    if (all.some((line) => !line.includes("<img") && !HEADING.test(line))) continue;
    const alt = all.flatMap((line) => Array.from(line.matchAll(ALT), (m) => m[1]!)).join(" ");
    const head = all.filter((line) => HEADING.test(line)).map(stripTags).join(" ").trim();
    if (head && !altCarries(head, alt)) continue;
    const at = page.parts.findIndex((part) => hiddenHeading(part) !== null);
    if (at < 0) continue;
    page.parts[at] = hiddenHeading(page.parts[at]!)!;
    page.hidden = true;
  }
}

/**
 * Sets each page's container class, photo for a page of pictures only,
 * and names untitled pages after their own plates or title, else the nearest real title above.
 */
export function classifyPages(pages: Page[], bookTitle: string): void {
  let lastReal = "";
  for (const page of pages) {
    const all = lines(page).filter((line) => !BARE_DIV.test(line));
    const isPhoto =
      all.some((line) => IMG_P.test(line)) &&
      !all.some(isTablePicture) &&
      all.every((line) => IMG_P.test(line) || HIDDEN.test(line) || CAPTION.test(line));
    page.pageClass = isPhoto ? "photo" : "main";

    if (!page.untitled) {
      lastReal = page.title;
      continue;
    }
    const html = all.filter((line) => !isTablePicture(line)).join(" ");
    // Titles are text, which the page escapes, so what is read from markup is unescaped.
    const alts = [...new Set(Array.from(html.matchAll(ALT), (m) => unescapeHtml(m[1]!)).filter(Boolean))];
    const own = /<h1\b[^>]*class="[^"]*\btitle\b[^"]*"[^>]*>(.*?)<\/h1>/s.exec(html);
    if (isPhoto && alts.length) page.title = alts.join("／");
    else if (own) page.title = unescapeHtml(stripTags(own[1]!)).trim();
    else page.title = lastReal || alts[0] || bookTitle;
  }
}
