import { parseXml } from "../docx/xml.js";

type Rgb = readonly [number, number, number];

const PAPER: Rgb = [255, 255, 255];
const BLACK: Rgb = [35, 31, 32];
/** What the inks look like on paper, by which of cyan, magenta and yellow are in full. */
const INKS: [cmy: readonly [number, number, number], look: Rgb][] = [
  [[0, 0, 0], PAPER], [[1, 0, 0], [0, 174, 239]], [[0, 1, 0], [236, 0, 140]], [[0, 0, 1], [255, 242, 0]],
  [[1, 1, 0], [46, 49, 146]], [[1, 0, 1], [0, 166, 81]], [[0, 1, 1], [237, 28, 36]], [[1, 1, 1], [54, 54, 57]],
];
/** Text has to stand out from the paper at least this much to be read, by the measure of WCAG. */
const CONTRAST = 4.5;
/** The channels of a grey differ by less than this. */
const GREY = 25;

const mixed = (parts: [share: number, look: Rgb][]): Rgb => [0, 1, 2].map((i) => parts.reduce((sum, [share, look]) => sum + share * look[i]!, 0)) as unknown as Rgb;

function printed([c = 0, m = 0, y = 0, k = 0]: number[]): Rgb {
  const own = [c, m, y];
  const inks = mixed(INKS.map(([cmy, look]) => [cmy.reduce((share, full, i) => share * (full ? own[i]! : 1 - own[i]!), 1), look]));
  return mixed([[1 - k, inks], [k, BLACK]]);
}

/** The colours of a book as a screen shows them, by the ids its text has them under. */
export function readColours(xml: string): Map<string, Rgb> {
  const found = new Map<string, Rgb>();
  for (const one of Array.from(parseXml(xml).getElementsByTagName("Color"))) {
    const values = (one.getAttribute("ColorValue") ?? "").trim().split(/\s+/).map(Number);
    const space = one.getAttribute("Space");
    if (values.some(Number.isNaN)) continue;
    if (space === "CMYK" && values.length === 4) found.set(one.getAttribute("Self") ?? "", printed(values.map((value) => value / 100)));
    else if (space === "RGB" && values.length === 3) found.set(one.getAttribute("Self") ?? "", values as unknown as Rgb);
  }
  return found;
}

const lightOf = (rgb: Rgb): number => {
  const [r, g, b] = rgb.map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};

/** Whether a colour is more than a grey. */
export const hasHue = (rgb: Rgb | undefined): boolean => !!rgb && Math.max(...rgb) - Math.min(...rgb) >= GREY;

/** A colour as a stylesheet has it, null for a grey and for one too light to read on white. */
export function readable(rgb: Rgb | undefined): string | null {
  if (!rgb || !hasHue(rgb) || 1.05 / (lightOf(rgb) + 0.05) < CONTRAST) return null;
  return `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}
