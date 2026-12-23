import type { DashMode, PanguOptions } from "../types.js";

// 盤古之白: one space at every boundary between a CJK ideograph and a half-width character,
// which is a Latin letter, a digit, or the 破折號 unless the book sets it tight.
// Punctuation gets none, as only ideographs trigger it.

const CJK = "\u4e00-\u9fff";
const alnum = (dash: PanguOptions["dash"]): string => (dash === "tight" ? "A-Za-z0-9" : "A-Za-z0-9\u2014");

function patterns(dash: PanguOptions["dash"]): { head: RegExp; tail: RegExp; starts: RegExp; ends: RegExp } {
  const half = alnum(dash);
  return {
    head: new RegExp(`([${CJK}])([${half}])`, "g"),
    // %, . and _ belong to the Latin run before them, as in `90%是` or `T.S.艾略特`.
    tail: new RegExp(`([${half}%._])([${CJK}])`, "g"),
    // The same two sides, for one character each.
    starts: new RegExp(`^[${half}]$`),
    ends: new RegExp(`^[${half}%._]$`),
  };
}

const PATTERNS = { space: patterns("space"), tight: patterns("tight") };

// A …… takes a space before CJK text, the centred ⋯⋯ does not.
const ELLIPSIS = new RegExp(`(…)([${CJK}])`, "g");

const NUMERALS = "〇一二三四五六七八九十百千零壹貳參肆伍陸柒捌玖拾";
const O_AFTER_NUMERAL = new RegExp(`([${NUMERALS}]) O(?![A-Za-z])`, "g");
const O_BEFORE_NUMERAL = new RegExp(`(?<![A-Za-z])O ([${NUMERALS}])`, "g");

/** A lone Latin O among CJK numerals is the numeral 〇, so it is closed up again. */
function closeNumeralO(text: string): string {
  let out = text;
  let previous: string;
  // A run such as O二二七O八八 needs two passes.
  do {
    previous = out;
    out = out.replace(O_AFTER_NUMERAL, "$1O").replace(O_BEFORE_NUMERAL, "O$1");
  } while (out !== previous);
  return out;
}

export function panguSpace(s: string, opts: PanguOptions): string {
  const { head, tail } = PATTERNS[opts.dash];
  let out = s.replace(head, "$1 $2").replace(tail, "$1 $2");
  if (opts.ellipsis === "space") out = out.replace(ELLIPSIS, "$1 $2");
  return closeNumeralO(out);
}

const IDEOGRAPH = new RegExp(`^[${CJK}]$`);

/** Whether two characters from separate runs straddle a boundary that takes a space. */
export function panguBoundary(a: string, b: string, opts: Pick<PanguOptions, "dash">): boolean {
  if (!a || !b) return false;
  const { starts, ends } = PATTERNS[opts.dash];
  return (IDEOGRAPH.test(a) && starts.test(b)) || (ends.test(a) && IDEOGRAPH.test(b));
}

/** 破折號 style: `double` turns a lone — into ——, `single` turns a run into one —. */
export function normalizeDashes(s: string, mode: DashMode = "keep"): string {
  if (mode === "double") return s.replace(/(?<!—)—(?!—)/g, "——");
  if (mode === "single") return s.replace(/—{2,}/g, "—");
  return s;
}
