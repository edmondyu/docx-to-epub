import JSZip from "jszip";
import type { Element } from "@xmldom/xmldom";
import { childElements, parseXml } from "../docx/xml.js";

/** An IDML file's parts, as their XML. */
export interface IdmlPackage {
  designmap: string;
  styles: string;
  preferences: string;
  /** The colours, which few files lack. */
  graphic: string | null;
  /** The fonts, among them those made of others. */
  fonts: string | null;
  /** In the order of the book. */
  spreads: string[];
  masters: string[];
  /** By their ids. */
  stories: Map<string, string>;
}

/** Whether the lines of a story, by its XML, run down. */
export const runsDown = (story: string): boolean => /StoryOrientation="Vertical"/.test(story);

/** Thrown for a file that is no IDML or lacks what it must have. */
export class IdmlError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "IdmlError";
  }
}

/** InDesign may write the end of a paragraph into the words, by the sign for it, which is what a `Br` is. */
const withEnds = (story: string): string =>
  story.replace(/<Content>(?:[^<]|<\?[^?]*\?>|<!\[CDATA\[[^]*?\]\]>)*<\/Content>/g, (words) => words.replace(/<!\[CDATA\[[^]*?\]\]>|\u2029|&#x2029;|&#8233;/gi, (one) => (one.startsWith("<!") ? one.replaceAll("\u2029", "]]></Content><Br/><Content><![CDATA[") : "</Content><Br/><Content>")));

export async function openIdml(data: Uint8Array): Promise<IdmlPackage> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch (error) {
    throw new IdmlError("The file is no IDML", error);
  }
  const read = async (path: string): Promise<string> => {
    const file = zip.file(path);
    if (!file) throw new IdmlError(`${path} is not in the IDML`);
    return file.async("string");
  };
  const designmap = await read("designmap.xml");
  const sources = (name: string): string[] =>
    childrenOf(parseXml(designmap).documentElement!, name).map((part) => part.getAttribute("src") ?? "");
  const stories = new Map<string, string>();
  for (const path of Object.keys(zip.files)) {
    const id = /^Stories\/Story_(.+)\.xml$/.exec(path)?.[1];
    if (id) stories.set(id, withEnds(await read(path)));
  }
  return {
    designmap,
    styles: await read("Resources/Styles.xml"),
    preferences: await read("Resources/Preferences.xml"),
    graphic: (await zip.file("Resources/Graphic.xml")?.async("string")) ?? null,
    fonts: (await zip.file("Resources/Fonts.xml")?.async("string")) ?? null,
    spreads: await Promise.all(sources("Spread").map(read)),
    masters: await Promise.all(sources("MasterSpread").map(read)),
    stories,
  };
}

export const child = (parent: Element, name: string): Element | undefined => childElements(parent).find(({ localName }) => localName === name);

export const childrenOf = (parent: Element, name: string): Element[] => childElements(parent).filter(({ localName }) => localName === name);

/** The attributes of an element, and the values its Properties hold. */
export function propertiesOf(element: Element): Map<string, string> {
  const found = new Map(Array.from(element.attributes, ({ name, value }) => [name, value]));
  const properties = child(element, "Properties");
  for (const one of properties ? childElements(properties) : []) {
    found.set(one.localName!, (one.textContent ?? "").trim());
    // The sign of a bullet is in attributes of its own.
    if (one.localName === "BulletChar") for (const { name, value } of Array.from(one.attributes)) found.set(name, value);
  }
  return found;
}
