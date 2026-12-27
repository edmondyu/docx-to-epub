import type { Raster } from "../tables/pdf.js";
import { textOf } from "./stories.js";
import type { StoryPara } from "./types.js";

/** A code is nearly as wide as high, whatever little is printed beside it. */
const SQUARE = 1.4;
/** The dark and the light of the squares in its corners run 1 : 1 : 3 : 1 : 1, each off by no more than this of one. */
const RUNS = [1, 1, 3, 1, 1];
const RUN_OFF = 0.5;
/** Codes have at least 21 squares across, and no more than so many in print. */
const ACROSS = { least: 15, most: 120 } as const;
/** The three corners are as large as each other, and as far apart, but for this share. */
const ALIKE = 0.25;
const ADDRESS = /(?:https?:\/\/|www\.)[\w\-.~:/?#[\]@!$&'()*+,;=%]*[\w/=#&-]/giu;

interface Corner {
  x: number;
  y: number;
  unit: number;
  count: number;
}

/** Whether a picture is a QR code, told by the three squares in its corners. */
export function isCode({ data, width, height }: Raster): boolean {
  if (!width || !height || Math.max(width, height) > SQUARE * Math.min(width, height)) return false;
  const isDark = (x: number, y: number): boolean => {
    const i = (y * width + x) * 4;
    return data[i]! + data[i + 1]! + data[i + 2]! < 384;
  };
  /** Where the runs of a line are those of a corner, as its middle and the width of one square. */
  const cornersIn = (length: number, at: (i: number) => boolean): { middle: number; unit: number }[] => {
    const edges = [0];
    for (let i = 1; i < length; i += 1) if (at(i) !== at(i - 1)) edges.push(i);
    edges.push(length);
    return edges.slice(0, -RUNS.length).flatMap((from, i) => {
      if (!at(from)) return [];
      const unit = (edges[i + RUNS.length]! - from) / 7;
      const fits = unit >= 1 && RUNS.every((run, j) => Math.abs(edges[i + j + 1]! - edges[i + j]! - run * unit) <= RUN_OFF * unit * Math.max(1, run / 2));
      return fits ? [{ middle: (edges[i + 2]! + edges[i + 3]!) / 2, unit }] : [];
    });
  };
  const corners: Corner[] = [];
  const step = Math.max(1, Math.floor(height / 400));
  for (let y = 0; y < height; y += step) {
    for (const { middle, unit } of cornersIn(width, (x) => isDark(x, y))) {
      const x = Math.floor(middle);
      const down = cornersIn(height, (at) => isDark(x, at)).find((one) => Math.abs(one.middle - y) <= 1.5 * unit && Math.abs(one.unit - unit) <= ALIKE * unit + 1);
      if (!down) continue;
      const known = corners.find((one) => Math.hypot(one.x - middle, one.y - down.middle) <= 2 * unit);
      if (known) known.count += 1;
      else corners.push({ x: middle, y: down.middle, unit, count: 1 });
    }
  }
  const sure = corners.filter(({ count }) => count > 1);
  return sure.some((a) => sure.some((b) => sure.some((c) => {
    if (a === b || a === c || b === c) return false;
    const [across, down] = [b.x - a.x, c.y - a.y];
    const [side, unit] = [Math.abs(across), a.unit];
    return Math.abs(b.y - a.y) <= 2 * unit && Math.abs(c.x - a.x) <= 2 * unit && Math.abs(side - Math.abs(down)) <= ALIKE * side
      && side / unit + 7 >= ACROSS.least && side / unit + 7 <= ACROSS.most && [b, c].every((one) => Math.abs(one.unit - unit) <= ALIKE * unit + 1);
  })));
}

/** What a code is called, with the address it leads to where its page says one and no more. */
export function codeName(language = "zh", page: Pick<StoryPara, "inlines">[] = []): string {
  const found = new Set(page.flatMap((para) => textOf(para).match(ADDRESS) ?? []));
  const address = found.size === 1 ? [...found][0]! : "";
  if (/^zh\b/i.test(language)) return /hans|cn|sg/i.test(language) ? `二维码${address && `，链接至 ${address}`}` : `二維碼${address && `，連結至 ${address}`}`;
  return /^ja\b/i.test(language) ? `QRコード${address && `：${address}`}` : `QR code${address && `, to ${address}`}`;
}
