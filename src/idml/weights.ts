import { hanOf } from "./print.js";
import { isRun, joined } from "./stories.js";
import type { Inline, StoryPara } from "./types.js";

type Run = Inline & { kind: "text" };

/** The weight of a style by what it is called, in hundreds as fonts have it, the first that fits. */
const NAMED: [RegExp, number][] = [[/^(?:ultra|extra)[\s-]?light$|^EL$|^thin$/i, 200], [/^light$|^L$/i, 300], [/^(?:regular|normal|book|roman)?$|^R$/i, 400], [/^medium$|^M$|^Md$/i, 500], [/^(?:semi|demi)[\s-]?bold$|^(?:SB|DB)$/i, 600], [/^bold$|^B$/i, 700], [/^(?:extra|ultra)[\s-]?bold$|^(?:EB|UB|heavy|H)$/i, 800], [/^black$|^U$/i, 900]];

/** The weight of a style of a font, null where its name tells none. */
export function levelOf(style: string): number | null {
  const name = style.replace(/^\$ID\//, "").trim();
  const level = /^W(\d)$/i.exec(name);
  return level ? Number(level[1]) * 100 : (NAMED.find(([pattern]) => pattern.test(name))?.[1] ?? null);
}

/** So much heavier than the text is meant to stand out, and so much of it at the most, as the text would else be of both weights. */
const HEAVIER = 200;
const MOST = 0.25;
/** Fewer letters do not tell what the text of a book is set in. */
const LEAST = 1000;
/** Text heavier than this is no light one that a medium stands out from. */
const PLAIN = 400;

/** Makes bold the Chinese that is set in a heavier weight of the font that most of the text is in a light one of, as a medium among light letters. `bold` of the paragraph stays as the file has it, as what tells titles goes by that. */
export function settleWeights(all: StoryPara[]): void {
  const families = new Map<string, Map<number, number>>();
  const setIn = ({ marks }: Run): [string, number] => {
    const [level] = marks.weight!.split(" ", 1) as [string];
    return [marks.weight!.slice(level.length + 1), Number(level)];
  };
  const weighed = (inlines: Inline[]): Run[] => inlines.filter((one): one is Run => isRun(one) && !!one.marks.weight);
  for (const one of all.flatMap(({ inlines }) => weighed(inlines))) {
    const [family, level] = setIn(one);
    const chinese = hanOf(one.text).length;
    const own = families.get(family) ?? new Map<number, number>();
    families.set(family, own.set(level, (own.get(level) ?? 0) + chinese));
  }
  /** What the text of each family is in, where something heavier stands out from it. */
  const usual = new Map([...families].flatMap(([family, levels]): [string, number][] => {
    const [[level, most]] = [...levels].sort((a, b) => b[1] - a[1]) as [[number, number]];
    const sum = (own: [number, number][]): number => own.reduce((count, [, letters]) => count + letters, 0);
    return most >= LEAST && level <= PLAIN && sum([...levels].filter(([one]) => one - level >= HEAVIER)) <= MOST * sum([...levels]) ? [[family, level]] : [];
  }));
  for (const para of all) {
    if (!weighed(para.inlines).length) continue;
    para.inlines = joined(para.inlines.map((one) => {
      if (!isRun(one) || !one.marks.weight) return one;
      const [family, level] = setIn(one);
      const { weight: _, ...marks } = one.marks;
      return { ...one, marks: { ...marks, bold: marks.bold || level - (usual.get(family) ?? level) >= HEAVIER } };
    }));
  }
}
