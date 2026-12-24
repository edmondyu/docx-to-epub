import { stripTags } from "../text/html.js";
import { CAPTION, IMG_P, type Page } from "./pages.js";

// 「表 1」 above a picture of the table names what follows it, unlike a 圖說, which stands below.
const TITLE_ABOVE = /^(?:表格?|Table|TABLE|Tab\.)\s*[0-9一二三四五六七八九十百]/;
/** 「上｜」 or 「左下｜」, which says which of several pictures a caption belongs to. */
const POSITION_LABEL = /^[㐀-鿿豈-﫿]{1,3}｜/;
const NUMBERED_CAPTION =
  /^圖\s*[0-9０-９一二三四五六七八九十百]+(?:\s*[-–.．‧·]\s*[0-9０-９一二三四五六七八九十]+)*(?:$|[\s：:、.．｜|])/;
const CAPTION_MAX_CHARS = 80;

/** Whether a line opens as 「圖三：」 or 「圖 2.1 」 does. */
export const isNumberedCaption = (text: string): boolean =>
  NUMBERED_CAPTION.test(text) && Array.from(text).length <= CAPTION_MAX_CHARS;

export const isPicture = (part: string | undefined): boolean => part !== undefined && IMG_P.test(part.trim());

const isCaption = (part: string | undefined): boolean => part !== undefined && CAPTION.test(part.trim());
const bare = (part: string): string => stripTags(part).trim();

/** plate-cap keeps the picture short enough to share a page with its caption. */
const capped = (part: string): string =>
  part.replace(/(<img\b[^>]*\bclass=")([^"]*\bfit\b[^"]*)(")/g, (all, open: string, classes: string, close: string) =>
    /\bplate-cap\b/.test(classes) ? all : `${open}${classes} plate-cap${close}`,
  );

const figure = (...parts: string[]): string[] => ["<div class=\"figure\">", ...parts, "</div>"];

/** Puts every picture and its captions in one box that no page break splits, as the Python does. */
export function groupFigures(pages: Page[]): void {
  for (const page of pages) {
    // A page of pictures only is already kept together.
    if (page.pageClass !== "main") continue;
    const { parts } = page;
    const end = (at: number, test: (part: string | undefined) => boolean): number => {
      while (test(parts[at])) at += 1;
      return at;
    };
    const leadsPicture = (at: number): boolean =>
      isCaption(parts[at]) && TITLE_ABOVE.test(bare(parts[at]!)) && isPicture(parts[end(at, isCaption)]);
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
