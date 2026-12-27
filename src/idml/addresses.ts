import type { Inline } from "./types.js";

export const isAddress = (link: string): boolean => /^(?:https?:\/\/|mailto:)\S+$/i.test(link);

const IN_URL = String.raw`[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]`;
const EMAIL = String.raw`(?<![\w.+-])[\w.+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+`;
const URL_LIKE = String.raw`(?<![\w@./-])(?:https?:\/\/${IN_URL}+|www\.[A-Za-z0-9-]+\.${IN_URL}+)`;
/** A name of a site alone, by how such names end. */
const SITE = String.raw`(?<![\w@./-])(?:[A-Za-z0-9-]{2,}\.)+(?:com|org|net|gov|edu|hk|tw)(?![\w-]|\.\w)(?:\/${IN_URL}*)?`;
const ADDRESS = new RegExp(`${EMAIL}|${URL_LIKE}|${SITE}`, "gi");
/** The name of a book, which may be that of a site. */
const BOOK_NAME = /《[^《》]*》|〈[^〈〉]*〉/g;
const BREAK = "\n";
/** Stands for what is in the line and is no letter. */
const OTHER = "\uFFFC";
/** An address goes on in the next line where it ends in one of these, or that begins with one. */
const GOES_ON = /[/\-_=&?%]$/;
const GOES_ON_WITH = /^[/_=&?%]/;

/** Without the stops and brackets after an address, but for a bracket whose other half is in it. */
function withoutTail(found: string): string {
  let out = found;
  for (;;) {
    const last = out.at(-1)!;
    const isAlone = (open: string, close: string): boolean => last === close && out.split(close).length > out.split(open).length;
    if (!/[.,;:!?'*]/.test(last) && !isAlone("(", ")") && !isAlone("[", "]")) return out;
    out = out.slice(0, -1);
  }
}

const targetOf = (address: string): string => (/^https?:\/\//i.test(address) ? address : /^[^/]*@/.test(address) ? `mailto:${address}` : `https://${address}`);

interface Found {
  from: number;
  to: number;
  target: string;
}

/** The addresses in a line with those broken over two lines whole again, by `breaks` to leave out, and those that may be broken with nothing to tell. */
function addressesIn(inlines: Inline[]): { found: Found[]; breaks: Set<number>; unsure: string[] } {
  const breaks = new Set<number>();
  const unsure: string[] = [];
  const textOf = (): string => inlines.map((one, i) => (one.kind === "text" ? one.text : breaks.has(i) ? "" : one.kind === "break" ? BREAK : OTHER)).join("");
  let at = 0;
  inlines.forEach((one, i) => {
    if (one.kind === "break") {
      const text = textOf();
      const line = text.slice(text.lastIndexOf(BREAK, at - 1) + 1, at);
      const next = text.slice(at + 1).split(BREAK)[0]!;
      const last = [...line.matchAll(new RegExp(URL_LIKE, "gi"))].at(-1);
      const isOpen = last !== undefined && last.index + last[0].length === line.length && new RegExp(`^${IN_URL}`).test(next) && !/^(?:https?:|www\.)/i.test(next);
      if (isOpen && (GOES_ON.test(line) || GOES_ON_WITH.test(next))) {
        breaks.add(i);
        return;
      }
      if (isOpen) unsure.push(last[0]);
    }
    at += one.kind === "text" ? one.text.length : 1;
  });
  const text = textOf();
  const names = [...text.matchAll(BOOK_NAME)].map((one) => [one.index, one.index + one[0].length]);
  const found = [...text.matchAll(ADDRESS)].flatMap((one) => {
    const own = withoutTail(one[0]);
    const isNamed = !/^(?:https?:|www\.)|@/i.test(own) && names.some(([from, to]) => one.index >= from! && one.index < to!);
    const isUnsure = unsure.some((part) => own === withoutTail(part)) && text[one.index + one[0].length] === BREAK;
    return isNamed || isUnsure ? [] : [{ from: one.index, to: one.index + own.length, target: targetOf(own) }];
  });
  return { found, breaks, unsure };
}

/** The addresses that print breaks over two lines with nothing to tell whether they are whole. */
export const brokenAddresses = (inlines: Inline[]): string[] => addressesIn(inlines).unsure;

/** The runs with a link on each address in them that has none. */
export function withAddresses(inlines: Inline[]): Inline[] {
  if (!inlines.some((one) => one.kind === "text" && /[@.]/.test(one.text))) return inlines;
  const { found, breaks } = addressesIn(inlines);
  if (!found.length) return inlines;
  let at = 0;
  return inlines.flatMap((one, i): Inline[] => {
    if (breaks.has(i)) return [];
    if (one.kind !== "text") {
      at += 1;
      return [one];
    }
    const { text } = one;
    const start = at;
    at += text.length;
    if (one.marks.link !== null && one.marks.link !== undefined && isAddress(one.marks.link)) return [one];
    const own = found.filter(({ from, to }) => from < at && to > start);
    const cuts = [...new Set([0, ...own.flatMap(({ from, to }) => [Math.max(0, from - start), Math.min(text.length, to - start)]), text.length])];
    return cuts.slice(1).map((to, n) => {
      const from = cuts[n]!;
      const link = own.find((address) => address.from <= start + from && address.to >= start + to);
      return { ...one, text: text.slice(from, to), ...(link && { marks: { ...one.marks, link: link.target } }) };
    });
  });
}
