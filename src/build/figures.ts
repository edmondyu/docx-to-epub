import { escapeHtml, stripTags } from "../text/html.js";
import { isTablePicture } from "./images.js";
import { CAPTION, IMG_P, type Page } from "./pages.js";

// 「表 1」 above a picture of the table names what follows it, unlike a 圖說, which stands below.
const TITLE_ABOVE = /^(?:表格?|Table|TABLE|Tab\.)\s*[0-9一二三四五六七八九十百]/;
/** Whether a line names the table pictured after it. */
export const isTitle = (text: string): boolean => TITLE_ABOVE.test(text);
/** 「上｜」 or 「左下｜」, which says which of several pictures a caption belongs to. */
const POSITION_LABEL = /^[㐀-鿿豈-﫿]{1,3}｜/;
const CAPTION_MAX_CHARS = 40;

/** In CJK characters, two of others taking the room of one. */
export const widthOf = (text: string): number => Array.from(text).reduce((sum, char) => sum + (/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u{20000}-\u{3ffff}]/u.test(char) ? 1 : 0.5), 0);

/** Whether a line right after a picture may be its 圖說: short, and not ending as a sentence does. */
export const maybeCaption = (text: string): boolean =>
  widthOf(text) <= CAPTION_MAX_CHARS && /[\p{L}\p{N}]/u.test(text) && !/[。！？!?…⋯，；：」』”]$/u.test(text);

/** A caption out of a picture's alt text, marked so the conservation check knows it is not from the text. */
export const altCaptionHtml = (text: string): string => `<p class="caption" data-source="alt">${escapeHtml(text)}</p>`;

export const isAltCaption = (part: string | undefined): boolean => part?.includes(" data-source=\"alt\"") ?? false;

export const isPicture = (part: string | undefined): boolean => part !== undefined && IMG_P.test(part.trim());

export const isCaption = (part: string | undefined): boolean => part !== undefined && CAPTION.test(part.trim());
/** Whether a part is a caption that names the table pictured after it. */
export const isTitleAbove = (part: string | undefined): boolean => isCaption(part) && isTitle(bare(part!));
const bare = (part: string): string => stripTags(part).trim();

/** plate-cap keeps the picture short enough to share a page with its caption, but for a table, which must stay legible. */
const capped = (part: string): string =>
  isTablePicture(part) ? part : part.replace(/(<img\b[^>]*\bclass=")([^"]*\bfit\b[^"]*)(")/g, (all, open: string, classes: string, close: string) =>
    /\bplate-cap\b/.test(classes) ? all : `${open}${classes} plate-cap${close}`,
  );

const figure = (...parts: string[]): string[] => ["<div class=\"figure\">", ...parts, "</div>"];

/** Puts every picture and its captions in one box that no page break splits, as the Python does. */
export function groupFigures(pages: Page[]): void {
  for (const page of pages) {
    const { parts } = page;
    // A page of pictures only has nothing to bind.
    if (page.pageClass === "photo" && !parts.some(isCaption)) continue;
    const end = (at: number, test: (part: string | undefined) => boolean): number => {
      while (test(parts[at])) at += 1;
      return at;
    };
    const leadsPicture = (at: number): boolean =>
      isTitleAbove(parts[at]) && isPicture(parts[end(at, isCaption)]);
    const captionsEnd = (at: number): number => {
      while (isCaption(parts[at]) && !leadsPicture(at)) at += 1;
      return at;
    };

    const out: string[] = [];
    for (let at = 0; at < parts.length; ) {
      const pictures = leadsPicture(at) ? end(at, isCaption) : at;
      const captions = end(pictures, isPicture);
      const next = captionsEnd(captions);
      if (captions === pictures || (next === captions && pictures === at)) {
        // Neither a picture nor, for a picture, a caption to bind it to.
        const plain = Math.max(captions, at + 1);
        out.push(...parts.slice(at, plain));
        at = plain;
        continue;
      }
      const above = parts.slice(at, pictures);
      const plates = parts.slice(pictures, captions).map(capped);
      const below = parts.slice(captions, next);
      const isPaired =
        !above.length &&
        plates.length > 1 &&
        plates.length === below.length &&
        below.every((caption) => POSITION_LABEL.test(bare(caption)));
      out.push(...(isPaired ? plates.flatMap((plate, i) => figure(plate, below[i]!)) : figure(...above, ...plates, ...below)));
      at = next;
    }
    page.parts = out;
  }
}
