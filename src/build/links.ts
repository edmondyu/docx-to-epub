import type { Element } from "@xmldom/xmldom";
import { R, contentElements, isW, wAttr } from "../docx/xml.js";
import { trimUrl } from "../text/autolink.js";
import type { Link } from "../types.js";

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

const linkWithin = (bookmark: string): Link => ({ target: `#${bookmark}`, href: null, bookmark });

function linkTo(target: string, fragment: string | null): Link {
  const address = fragment && !target.includes("#") ? `${target}#${fragment}` : target;
  return { target: address, href: safeHref(address) };
}

/** The arguments and switches of a field, such as `HYPERLINK "https://…" \l "part"`. */
export function fieldLink(instruction: string): Link | null {
  const [name, ...rest] = [...instruction.matchAll(/"((?:\\.|[^"\\])*)"|(\S+)/g)].map(
    ([, quoted, bare]) => ({ text: (quoted ?? bare!).replace(/\\(["\\])/g, "$1"), isSwitch: quoted === undefined && bare!.startsWith("\\") }),
  );
  const command = name?.text.toUpperCase() ?? "";
  // A cross-reference is a link when it has \h.
  if (/^(?:PAGE|NOTE)?REF$/.test(command)) {
    const isLink = rest.some(({ text, isSwitch }) => isSwitch && /^\\h$/i.test(text));
    return isLink && rest[0] && !rest[0].isSwitch ? linkWithin(rest[0].text) : null;
  }
  if (command !== "HYPERLINK") return null;
  let target: string | null = null;
  let fragment: string | null = null;
  rest.forEach(({ text, isSwitch }, i) => {
    const before = rest[i - 1];
    if (isSwitch) return;
    if (!before?.isSwitch || !/^\\[lot*]$/i.test(before.text)) target ??= text;
    else if (/^\\l$/i.test(before.text)) fragment = text;
  });
  if (target !== null) return linkTo(target, fragment);
  return fragment === null ? null : linkWithin(fragment);
}

/**
 * The link of each element of a paragraph's content that Word links to an address or a bookmark,
 * by a w:hyperlink or a field.
 */
export function collectLinks(p: Element, rels: ReadonlyMap<string, string>, links: Map<Element, Link>): void {
  const linkAll = (root: Element, link: Link | null): void => {
    if (link) for (const element of Array.from(root.getElementsByTagName("*"))) links.set(element, link);
  };
  // One entry per open field. A field left open ends with its paragraph, lest it link the rest of the book.
  const fields: { instruction: string; link: Link | null; isResult: boolean }[] = [];
  for (const element of contentElements(p)) {
    if (isW(element, "hyperlink")) {
      const id = element.getAttributeNS(R, "id");
      const anchor = wAttr(element, "anchor");
      if (id) linkAll(element, linkTo(rels.get(id) ?? "", anchor));
      else if (anchor) linkAll(element, linkWithin(anchor));
    } else if (isW(element, "fldSimple")) {
      linkAll(element, fieldLink(wAttr(element, "instr") ?? ""));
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
    } else if (!links.has(element)) {
      // Each element by itself, as a field may begin or end within a run.
      const link = fields.filter((field) => field.link).at(-1)?.link;
      if (link) links.set(element, link);
    }
  }
}

const MAIL = /^(?:mailto:)?[^\s@/]+@[^\s@/]+\.[^\s@/]+$/i;

/** Whether the whole of a link's words is a web or mail address. */
export const isAddress = (shown: string): boolean =>
  /^(?:https?:\/\/|www\.)\S+$/i.test(trimUrl(shown.trim())) || MAIL.test(trimUrl(shown.trim()));

/**
 * An address in the form two are compared in: only what cannot lead elsewhere is folded,
 * the case of the host, needless escapes and, by the house rule, a slash at the end.
 */
function comparable(address: string): string {
  if (MAIL.test(address.split("?")[0]!)) return address.replace(/^mailto:/i, "").split("?")[0]!.toLowerCase();
  if (!URL.canParse(address)) return address;
  const { href } = new URL(address);
  return href
    .replace(/%[0-9a-f]{2}/gi, (escape) => {
      const char = String.fromCharCode(parseInt(escape.slice(1), 16));
      return /[\w.~-]/.test(char) ? char : escape.toUpperCase();
    })
    .replace(/\/$/, "");
}

/** Whether a link's words are the very address it leads to, with or without the punctuation of the sentence. */
export function isOwnAddress(shown: string, target: string): boolean {
  const scheme = /^https?:\/\//i.exec(target)?.[0] ?? "https://";
  return [shown.trim(), trimUrl(shown.trim())].some(
    (text) => comparable(/^www\./i.test(text) ? scheme + text : text) === comparable(target),
  );
}

/** The links of a paragraph that lead from a picture alone, which stays while its link goes. */
export function pictureLinks(p: Element, links: ReadonlyMap<Element, Link>): Link[] {
  const linked = [...contentElements(p)].filter((element) => links.has(element));
  const of = (elements: Element[]): Set<Link> => new Set(elements.map((element) => links.get(element)!));
  const worded = of(linked.filter((element) => isW(element, "t") && element.textContent?.trim()));
  const pictured = of(linked.filter((element) => ["drawing", "pict", "object"].some((name) => isW(element, name))));
  return [...pictured].filter((link) => !worded.has(link));
}
