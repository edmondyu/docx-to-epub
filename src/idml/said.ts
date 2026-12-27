import { around, shifted } from "./layout.js";
import { letterBox, lettersOf, reachIn } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import { isListItem, saidTogether, textOf } from "./stories.js";
import type { Box } from "./types.js";

/** What comes before the words of a picture that has several. */
export const IN_PICTURE = "圖中文字：";

/** What is said of a cell with nothing in it, without which the next would seem to be of its column. */
export const BLANK = "（空）";

/** The words of a table or a diagram in one line: cells apart from cells, and rows from rows, by signs that no cell has itself. */
export function saidInRows(rows: string[][]): string {
  const own = rows.map((row) => row.map((cell) => cell.replace(/\s+/g, " ").trim()).filter(Boolean)).filter((row) => row.length);
  const [apart, end] = own.some((row) => row.some((cell) => /[、；]/.test(cell))) ? ["；", "。"] : ["、", "；"];
  const last = own.at(-1)?.at(-1);
  // A cell's own full stop goes where a sign follows it.
  const bare = (cell: string): string => cell.replace(/。$/, "");
  const said = own.map((row) => row.map(bare).join(apart)).join(end);
  return last?.endsWith("。") ? `${said}。` : said;
}

/** Words in one frame, in the points of the PDF's page. */
interface Cell {
  lines: { text: string; isItem: boolean }[];
  /** Where its letters are, or its frame where they are not found. */
  spots: { x: number; y: number; em: number }[];
  frame: Box | null;
  /** How many of its letters stand under the one before, less those that stand beside it. */
  down: number;
}

/** How far a point is out of a box. */
const outOf = ({ x0, y0, x1, y1 }: Box, x: number, y: number): number => Math.max(x0 - x, x - x1, 0) + Math.max(y0 - y, y - y1, 0);

/** The words of a picture, those of one frame together, whichever story they are of. */
function cellsOf({ print, match, layout }: IdmlBook, words: BookPara[]): Cell[] {
  const cells = new Map<string, Cell>();
  for (const para of words.flatMap((one) => one.cells ?? [one])) {
    const { story, page: on, place } = para;
    const text = textOf(para).trim();
    if (!text) continue;
    const page = print[place?.page ?? on + match.offset]!;
    const frames = layout.frames.filter((one) => one.story === story && one.page === (place ? place.page - match.offset : on)).map(({ box }) => box);
    const cellAt = (at: number): Cell => {
      const key = `${story} ${page.number} ${at}`;
      const [own, { left, top }] = [frames[at], page];
      const cell = cells.get(key) ?? { lines: [], spots: [], down: 0, frame: own ? shifted(own, left, top) : null };
      cells.set(key, cell);
      return cell;
    };
    const length = place ? reachIn(print, place, para) : 0;
    const frameAt = (i: number): number => {
      const far = frames.map((box) => outOf(box, page.x[place!.at + i]!, page.y[place!.at + i]!));
      return Math.max(0, far.indexOf(Math.min(...far)));
    };
    // The text goes on in the next frame at the letter that is first printed there.
    let [at, letters, line] = [length ? frameAt(0) : 0, 0, ""];
    const end = (): void => {
      const own = line.trim();
      if (own) cellAt(at).lines.push({ text: own, isItem: (!!para.look.mark || isListItem(para)) && text.startsWith(own) });
      line = "";
    };
    for (const one of text) {
      const count = lettersOf(one).length;
      if (count && letters < length) {
        const next = frameAt(letters);
        if (next !== at) end();
        at = next;
        const cell = cellAt(at);
        const [x, y] = [page.x[place!.at + letters]! + page.left, page.y[place!.at + letters]! + page.top];
        const last = cell.spots.at(-1);
        if (last && (x !== last.x || y !== last.y)) cell.down += Math.sign(Math.abs(y - last.y) - Math.abs(x - last.x));
        cell.spots.push({ x, y, em: para.size ?? 10 });
      }
      letters += count;
      line += one;
    }
    end();
  }
  return [...cells.values()].filter(({ lines }) => lines.length);
}

/** Cells that share this much of the lower one's height stand in one row. */
const LEVEL = 0.5;

/** The words printed in a picture, read frame by frame and row by row, the way the letters of most of its frames run. */
export function saidInPicture(book: IdmlBook, words: BookPara[]): string {
  const cells = cellsOf(book, words);
  const runs = cells.map(({ down }) => Math.sign(down)).reduce((sum, one) => sum + one, 0);
  const isUpright = runs ? runs > 0 : book.isVertical;
  const placed = cells.map((cell) => {
    const own = cell.down ? cell.down > 0 : isUpright;
    const box = cell.spots.length ? cell.spots.map(({ x, y, em }) => letterBox(x, y, em, own)).reduce(around) : cell.frame ?? { x0: 0, y0: 0, x1: 0, y1: 0 };
    // Upright rows go from the right, each from its top.
    const [from, to, start] = isUpright ? [-box.x1, -box.x0, box.y0] : [box.y0, box.y1, box.x0];
    return { text: saidTogether(cell.lines), from, to, start };
  }).sort((a, b) => a.from - b.from || a.start - b.start);
  if (placed.length < 2) return placed[0]?.text.replace(/\s+/g, " ").trim() ?? "";

  type Placed = (typeof placed)[number];
  const isLevel = (a: Placed, b: Placed): boolean => Math.min(a.to, b.to) - Math.max(a.from, b.from) >= LEVEL * Math.min(a.to - a.from, b.to - b.from);
  const rows: Placed[][] = [];
  for (const one of placed) {
    const row = rows.find((own) => own.some((other) => isLevel(one, other)));
    if (row) row.push(one);
    else rows.push([one]);
  }
  // Where one is level with two that are not with each other, there are no rows to tell.
  const isClear = rows.every((row, i) => row.every((one) => row.every((other) => isLevel(one, other)) && !rows.some((other, j) => i !== j && other.some((far) => isLevel(one, far)))));
  const said = isClear ? rows.map((row) => row.sort((a, b) => a.start - b.start)) : [placed];
  return `${IN_PICTURE}${saidInRows(said.map((row) => row.map(({ text }) => text)))}`;
}
