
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
