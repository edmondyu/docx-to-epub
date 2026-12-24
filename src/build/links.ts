import type { Element } from "@xmldom/xmldom";
import { R, W, contentElements, isW, wAttr, wText } from "../docx/xml.js";
import { trimUrl } from "../text/autolink.js";
import type { Link, LinkIssue } from "../types.js";

/** The addresses a book may link to; a file or a script is none of them. */
const SCHEME = /^(?:https?|mailto):./i;
// A URL holds only these; anything else in an address Word kept is percent-encoded.
const URL_CHARS = /^[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]*$/;

/** The address as an EPUB may hold it, null for one that it may not. */
function safeHref(target: string): string | null {
  const address = target.trim();
  if (!SCHEME.test(address) || !URL.canParse(address)) return null;
  return URL_CHARS.test(address) ? address : new URL(address).href;
}

function linkTo(target: string, fragment: string | null): Link {
  const address = fragment && !target.includes("#") ? `${target}#${fragment}` : target;
  return { target: address, href: safeHref(address) };
}

/** The arguments and switches of a field, such as `HYPERLINK "https://…" \l "part"`. */
function fieldLink(instruction: string): Link | null {
  const [name, ...rest] = [...instruction.matchAll(/"((?:\\.|[^"\\])*)"|(\S+)/g)].map(
    ([, quoted, bare]) => ({ text: (quoted ?? bare!).replace(/\\(["\\])/g, "$1"), isSwitch: quoted === undefined && bare!.startsWith("\\") }),
  );
  if (name?.text.toUpperCase() !== "HYPERLINK") return null;
  let target: string | null = null;
  let fragment: string | null = null;
  rest.forEach(({ text, isSwitch }, i) => {
    const before = rest[i - 1];
    if (isSwitch) return;
    if (!before?.isSwitch || !/^\\[lot]$/i.test(before.text)) target ??= text;
    else if (/^\\l$/i.test(before.text)) fragment = text;
  });
  return target === null ? null : linkTo(target, fragment);
}

/**
 * The link of each run of a paragraph that Word links to an address outside the document,
 * by a w:hyperlink or a HYPERLINK field. A link within the document, as in a table of contents, is none.
 */
export function collectLinks(p: Element, rels: ReadonlyMap<string, string>, links: Map<Element, Link>): void {
  const linkRuns = (root: Element, link: Link | null): void => {
    if (link) for (const run of Array.from(root.getElementsByTagNameNS(W, "r"))) links.set(run, link);
  };
  // One entry per open field. A field left open ends with its paragraph, lest it link the rest of the book.
  const fields: { instruction: string; link: Link | null; isResult: boolean }[] = [];
  for (const element of contentElements(p)) {
    if (isW(element, "hyperlink")) {
      const id = element.getAttributeNS(R, "id");
      if (id) linkRuns(element, linkTo(rels.get(id) ?? "", wAttr(element, "anchor")));
    } else if (isW(element, "fldSimple")) {
      linkRuns(element, fieldLink(wAttr(element, "instr") ?? ""));
    } else if (isW(element, "instrText")) {
      const field = fields.at(-1);
      if (field && !field.isResult) field.instruction += element.textContent ?? "";
    } else if (isW(element, "fldChar")) {
      const type = wAttr(element, "fldCharType");
      const field = fields.at(-1);
      if (type === "begin") fields.push({ instruction: "", link: null, isResult: false });
      else if (type === "end") fields.pop();
      else if (type === "separate" && field) {
        field.isResult = true;
        field.link = fieldLink(field.instruction);
      }
    } else if (isW(element, "r") && !links.has(element)) {
      const link = fields.filter((field) => field.link).at(-1)?.link;
      if (link) links.set(element, link);
    }
  }
}

const plain = (address: string): string => {
  const text = address.trim().replace(/^mailto:/i, "").replace(/\/$/, "");
  try {
    return decodeURIComponent(text).toLowerCase();
  } catch {
    return text.toLowerCase();
  }
};

/** Whether the words of a link are an address, and not the one it leads to. */
export function showsAnother(shown: string, target: string): boolean {
  const address = trimUrl(shown.trim());
  if (!/^(?:https?:\/\/|www\.)\S+$/i.test(address) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return false;
  const bare = (text: string): string => plain(text).replace(/^https?:\/\//, "");
  return /^www\./i.test(address) ? bare(address) !== bare(target) : plain(address) !== plain(target);
}

/** The links of a paragraph that lead from a picture alone, which stays while its link goes. */
export function pictureLinks(p: Element, links: ReadonlyMap<Element, Link>): LinkIssue[] {
  const runs = [...contentElements(p)].filter((element) => links.has(element));
  const worded = new Set(runs.filter((run) => wText(run).trim()).map((run) => links.get(run)!.target));
  const holdsPicture = (run: Element): boolean =>
    ["drawing", "pict", "object"].some((name) => run.getElementsByTagNameNS(W, name).length);
  const targets = new Set(runs.filter(holdsPicture).map((run) => links.get(run)!.target));
  return [...targets].filter((target) => !worded.has(target)).map((target) => ({ kind: "dropped", shown: "圖片", target }));
}
