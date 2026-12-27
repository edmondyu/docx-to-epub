import { bodyLook } from "./headings.js";
import type { IdmlBook } from "./read.js";
import { lengthName } from "./setting.js";

/** The least and the most a title may be to the text, as one much larger has a letter to a line on a phone, and what the sheet has it as. */
const SIZES = [{ least: 1.2, most: 1.8, usual: 1.6 }, { least: 1.1, most: 1.5, usual: 1.4 }, { least: 1, most: 1.3, usual: 1.2 }, { least: 1, most: 1.15, usual: 1 }] as const;

export interface TitleSizes {
  /** The class of a title that is not as large as most of its level. */
  classOf(index: number): string;
  css: string;
}

const className = (size: number): string => `title-size-${lengthName(size)}`;

/** How large the titles, each of its parts, are to the text in print, where that is known. */
export function titleSizes({ paragraphs, infos }: Pick<IdmlBook, "paragraphs" | "infos">, levels: readonly number[], titles: number[][]): TitleSizes {
  const { size: body } = bodyLook(infos);
  const own = new Map<number, number>();
  // From the last on, the largest under a title are known before it, by their levels.
  let under = [0, 0, 0, 0, 0];
  for (const parts of body ? [...titles].reverse() : []) {
    const at = parts[0]!;
    const level = levels[at]!;
    const { least, most } = SIZES[level - 1]!;
    // A title is as large as the largest of its parts.
    const size = Math.max(...parts.map((one) => paragraphs[one]!.size ?? 0));
    if (!size) continue;
    // None is smaller than one below it.
    const shown = Math.max(Math.min(most, Math.max(least, Math.round((size / body) * 20) / 20)), ...under.slice(level + 1));
    own.set(at, shown);
    under = under.map((known, one) => (one > level ? 0 : one === level ? Math.max(known, shown) : known));
  }
  const usual = SIZES.map((one, i) => {
    const counts = new Map<number, number>();
    for (const [at, size] of own) if (levels[at] === i + 1) counts.set(size, (counts.get(size) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? one.usual;
  });
  const others = [...new Set([...own].flatMap(([at, size]) => (size === usual[levels[at]! - 1] ? [] : [size])))].sort((a, b) => a - b);
  return {
    classOf: (index): string => {
      const size = own.get(index);
      return size === undefined || size === usual[levels[index]! - 1] ? "" : className(size);
    },
    css: usual.map((size, i) => (size === SIZES[i]!.usual ? "" : `.hltr h${i + 1}, .vrtl h${i + 1} { font-size: ${size}em; }\n`)).join("")
      + others.map((size) => `${["h1", "h2", "h3", "h4"].flatMap((name) => [`.hltr ${name}.${className(size)}`, `.vrtl ${name}.${className(size)}`]).join(", ")} { font-size: ${size}em; }\n`).join(""),
  };
}
