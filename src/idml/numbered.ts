import type { PictureItem } from "../rules/pictures.js";
import type { PdfSource, Raster } from "../tables/pdf.js";
import { encodePng } from "../tables/png.js";
import type { ImageProcessor } from "../types.js";
import type { PageCandidates } from "./candidates.js";
import { cropped } from "./capture.js";
import { judgeItems } from "./judge.js";
import type { Box } from "./types.js";

/** Five rows of three for each character of a number, a bit a pixel. */
const GLYPHS: Record<string, number[]> = {
  0: [7, 5, 5, 5, 7], 1: [2, 6, 2, 2, 7], 2: [7, 1, 7, 4, 7], 3: [7, 1, 7, 1, 7], 4: [5, 5, 7, 1, 1],
  5: [7, 4, 7, 1, 7], 6: [7, 4, 7, 5, 7], 7: [7, 1, 1, 1, 1], 8: [7, 5, 7, 5, 7], 9: [7, 5, 7, 1, 7],
  P: [7, 5, 7, 4, 4], T: [7, 2, 2, 2, 2],
};
const PICTURE = [220, 0, 90];
const TEXT = [0, 90, 220];
/** The longer side of what is sent, in pixels, for a page and for a spread. */
const PAGE_EDGE = 1024;
const SPREAD_EDGE = 1536;

/** Pixels to the point at which a page is drawn to be judged. */
export function judgedScale({ trim }: PageCandidates): number {
  const [width, height] = [trim.x1 - trim.x0, trim.y1 - trim.y0];
  return (width > height ? SPREAD_EDGE : PAGE_EDGE) / Math.max(width, height);
}

/** The page as trimmed, drawn at `scale`, with a thin box and a number on each candidate. */
export function numberedPage(drawn: Raster, { trim, candidates }: PageCandidates, scale: number): Raster {
  const [left, top] = [Math.max(0, Math.round(trim.x0 * scale)), Math.max(0, Math.round(trim.y0 * scale))];
  const { data, width, height } = cropped(drawn, { x0: trim.x0 * scale, y0: trim.y0 * scale, x1: trim.x1 * scale, y1: trim.y1 * scale });
  const fill = (x0: number, y0: number, x1: number, y1: number, colour: number[]): void => {
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y += 1) for (let x = Math.max(0, x0); x < Math.min(width, x1); x += 1) data.set([...colour, 255], (y * width + x) * 4);
  };
  const taken: Box[] = [];
  const pixel = 3;
  for (const { id, kind, box } of [...candidates].reverse()) {
    const colour = kind === "text" ? TEXT : PICTURE;
    const line = kind === "text" ? 1 : 2;
    const [x0, y0, x1, y1] = [box.x0 * scale - left, box.y0 * scale - top, box.x1 * scale - left, box.y1 * scale - top].map(Math.round) as [number, number, number, number];
    fill(x0, y0, x1, y0 + line, colour);
    fill(x0, y1 - line, x1, y1, colour);
    fill(x0, y0, x0 + line, y1, colour);
    fill(x1 - line, y0, x1, y1, colour);
    const [w, h] = [(id.length * 4 + 1) * pixel, 7 * pixel];
    // Above its box, so as not to hide the first letter, and beside another number, not over it.
    const above = y0 - h >= 0 ? y0 - h : y0;
    const spot: Box = { x0: Math.min(Math.max(0, x0), width - w), y0: Math.min(Math.max(0, above), height - h), x1: 0, y1: 0 };
    const meets = (one: Box): boolean => spot.x0 < one.x1 && one.x0 < spot.x0 + w && spot.y0 < one.y1 && one.y0 < spot.y0 + h;
    for (let tries = 0; tries < 40 && taken.some(meets); tries += 1) {
      spot.x0 += w;
      if (spot.x0 + w > width) Object.assign(spot, { x0: 0, y0: Math.min(spot.y0 + h, height - h) });
    }
    taken.push({ ...spot, x1: spot.x0 + w, y1: spot.y0 + h });
    fill(spot.x0, spot.y0, spot.x0 + w, spot.y0 + h, colour);
    [...id].forEach((char, i) => GLYPHS[char]!.forEach((row, down) => {
      for (let across = 0; across < 3; across += 1) if (row & (4 >> across)) fill(spot.x0 + (1 + i * 4 + across) * pixel, spot.y0 + (1 + down) * pixel, spot.x0 + (2 + i * 4 + across) * pixel, spot.y0 + (2 + down) * pixel, [255, 255, 255]);
    }));
  }
  return { data, width, height };
}

/** What a model is shown of a page: what is on it, and the page with a number on each, as a JPEG. */
export async function shownToModel(pdf: PdfSource, page: PageCandidates, images: ImageProcessor): Promise<{ items: PictureItem[]; image: Uint8Array }> {
  const scale = judgedScale(page);
  const { data } = await images.toSrgbJpeg(await encodePng(numberedPage(await pdf.render(page.number, scale), page, scale)));
  return { items: judgeItems(page), image: data };
}
