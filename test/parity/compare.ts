import { DOMParser, type Document, type Element } from "@xmldom/xmldom";
import JSZip from "jszip";

export interface EpubComparison {
  /** The title of each spine page, the Python's first. */
  chapterTitles: [string[], string[]];
  textEqual: boolean;
  spineEqual: boolean;
  /** One line per difference, quoting at most 20 characters of the book. */
  diffs: string[];
}

interface Page {
  href: string;
  title: string;
  text: string;
}

interface Book {
  /** Media types the manifest lists, stylesheets aside, with their counts. */
  manifest: Map<string, number>;
  pages: Page[];
}

const EXCERPT = 20;

/** Visible text as compared: NFKC, then with all whitespace gone. */
const normalize = (text: string): string => text.normalize("NFKC").replace(/\s+/gu, "");

const parse = (xml: string, type: "application/xml" | "application/xhtml+xml"): Document =>
  new DOMParser({ onError: () => {} }).parseFromString(xml, type);

const elements = (root: Document | Element, name: string): Element[] =>
  Array.from(root.getElementsByTagNameNS("*", name));

const dirOf = (path: string): string => path.slice(0, path.lastIndexOf("/") + 1);

/** The page's first heading, else its head title. */
function pageTitle(page: Document): string {
  for (const level of ["h1", "h2", "h3", "h4", "h5", "h6"]) {
    const heading = elements(page, level)[0];
    if (heading) return normalize(heading.textContent ?? "");
  }
  return normalize(elements(page, "title")[0]?.textContent ?? "");
}

async function readBook(epub: Uint8Array): Promise<Book> {
  const zip = await JSZip.loadAsync(epub);
  const read = async (path: string): Promise<string> => {
    const file = zip.file(path);
    if (!file) throw new Error(`${path} is not in the EPUB`);
    return file.async("string");
  };
  const container = parse(await read("META-INF/container.xml"), "application/xml");
  const opfPath = elements(container, "rootfile")[0]?.getAttribute("full-path") ?? "";
  const opf = parse(await read(opfPath), "application/xml");

  const items = new Map<string, { href: string; type: string }>();
  const manifest = new Map<string, number>();
  for (const item of elements(opf, "item")) {
    const type = item.getAttribute("media-type") ?? "";
    items.set(item.getAttribute("id") ?? "", { href: item.getAttribute("href") ?? "", type });
    if (type !== "text/css") manifest.set(type, (manifest.get(type) ?? 0) + 1);
  }

  // A book that cannot be read must not compare equal to another for want of anything to compare.
  const refs = elements(opf, "itemref");
  if (!refs.length) throw new Error("the EPUB has no spine items");
  const pages: Page[] = [];
  for (const ref of refs) {
    const item = items.get(ref.getAttribute("idref") ?? "");
    if (!item) throw new Error(`spine item ${ref.getAttribute("idref")} is not in the manifest`);
    const page = parse(await read(dirOf(opfPath) + item.href), "application/xhtml+xml");
    const body = elements(page, "body")[0];
    if (!body) throw new Error(`spine page ${item.href} has no body`);
    pages.push({ href: item.href, title: pageTitle(page), text: normalize(body.textContent ?? "") });
  }
  return { manifest, pages };
}

/** Where two strings first part, with a short excerpt of each from there. */
function firstDifference(a: string, b: string): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const excerpt = (s: string): string => JSON.stringify(s.slice(i, i + EXCERPT));
  return `at ${i}: python ${excerpt(a)} vs node ${excerpt(b)}`;
}

const short = (s: string): string => JSON.stringify(s.slice(0, EXCERPT));

/**
 * Compares the Python's EPUB with the Node one:
 * page titles, visible text per spine page, and the manifest's media types and spine length.
 * File names, ids and CSS are left out, since the two name and style things their own way.
 */
export async function compareEpubs(python: Uint8Array, node: Uint8Array): Promise<EpubComparison> {
  const [a, b] = await Promise.all([readBook(python), readBook(node)]);
  const diffs: string[] = [];

  const spineLength = a.pages.length === b.pages.length;
  if (!spineLength) diffs.push(`spine length: python ${a.pages.length} vs node ${b.pages.length}`);
  const types = new Set([...a.manifest.keys(), ...b.manifest.keys()]);
  let manifestEqual = true;
  for (const type of [...types].sort()) {
    const [m, n] = [a.manifest.get(type) ?? 0, b.manifest.get(type) ?? 0];
    if (m === n) continue;
    manifestEqual = false;
    diffs.push(`manifest ${type}: python ${m} vs node ${n}`);
  }

  let textEqual = spineLength;
  const pages = Math.max(a.pages.length, b.pages.length);
  for (let i = 0; i < pages; i++) {
    const [p, n] = [a.pages[i], b.pages[i]];
    if (!p || !n) {
      const [side, page] = p ? ["python", p] : ["node", n!];
      diffs.push(`spine ${i}: only ${side} has ${page.href} ${short(page.title)}`);
      continue;
    }
    if (p.title !== n.title) diffs.push(`spine ${i} title: python ${short(p.title)} vs node ${short(n.title)}`);
    if (p.text !== n.text) {
      textEqual = false;
      diffs.push(`spine ${i} text ${firstDifference(p.text, n.text)}`);
    }
  }

  return {
    chapterTitles: [a.pages.map((page) => page.title), b.pages.map((page) => page.title)],
    textEqual,
    spineEqual: spineLength && manifestEqual,
    diffs,
  };
}
