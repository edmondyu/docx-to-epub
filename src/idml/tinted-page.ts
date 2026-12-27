import type { Raster } from "../tables/pdf.js";
import { inkOf } from "./capture.js";
import { areaOf, clipped, grown } from "./layout.js";
import type { Box } from "./types.js";

/** As light as this in every channel is paper. */
const PAPER = 250;
/** How far within its trim a page is looked at, and how far about a drawing its edge may go, in pixels. */
const EDGE = 2;

/** So many corners of its box show the ground about a drawing, while a photograph has its own there. */
const CORNERS = 3;

/** Whether a page is one tint from edge to edge with nothing on it but a drawing, which shows the tint about it within its box, both boxes in pixels of the raster. */
export function isAloneOnTint(page: Raster, trim: Box, box: Box): boolean {
  const inner = grown({ x0: Math.ceil(trim.x0), y0: Math.ceil(trim.y0), x1: Math.floor(trim.x1), y1: Math.floor(trim.y1) }, -EDGE);
  const seen = clipped(inner, { x0: 0, y0: 0, x1: page.width, y1: page.height });
  if (!areaOf(seen)) return false;
  const at = (seen.y0 * page.width + seen.x0) * 4;
  const ground = [...page.data.subarray(at, at + 3)];
  if (ground.every((level) => level >= PAPER)) return false;
  const [x0, y0, x1, y1] = [Math.ceil(box.x0), Math.ceil(box.y0), Math.floor(box.x1) - 1, Math.floor(box.y1) - 1];
  const open = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].filter(([x, y]) => !inkOf(page, { x0: x!, y0: y!, x1: x! + 1, y1: y! + 1 }, ground));
  return open.length >= CORNERS && !inkOf(page, seen, ground, [grown(box, EDGE)]);
}
