import JSZip from "jszip";
import { openIdml, type IdmlPackage } from "./package.js";

/** What every file has alike, and the reader knows by these ids. */
const SHARED = /^(?:Swatch\/None|Color\/(?:Black|Paper|Registration|Cyan|Magenta|Yellow))$/;

const SELF = /\bSelf="([^"]*)"/g;
/** The value of an attribute, or what an element other than one of the text holds; what a variable says is of the text. */
const VALUES = /((?<!\bResultText)=")([^"]*)(?=")|(<(?!Content\b)[\w:]+(?:\s[^<>]*)?>)([^<>]+)(?=<\/)/g;
const FONT = /<CompositeFont\b[^>]*\bName="([^"]*)"[^]*?<\/CompositeFont>/g;

const partsOf = ({ designmap, styles, preferences, graphic, fonts, spreads, masters, stories }: IdmlPackage): string[] => [designmap, styles, preferences, graphic ?? "", fonts ?? "", ...spreads, ...masters, ...stories.values()];
const fontsIn = ({ fonts }: IdmlPackage): Map<string, string> => new Map([...(fonts ?? "").matchAll(FONT)].map(([whole, name]) => [name!, whole]));

/** What is in the root of an XML document. */
const inner = (xml: string): string => /^(?:\s*<[?!][^>]*>)*\s*<[^>]*[^/]>([^]*)<\/[^>]*>\s*$/.exec(xml)?.[1] ?? "";
/** The first document with what is in the others too. */
function together(all: (string | null)[]): string | null {
  const [first, ...others] = all.filter((xml) => xml !== null);
  if (first === undefined) return null;
  const whole = first.replace(/<([\w:]+)([^<>]*)\/>\s*$/, "<$1$2></$1>");
  const end = whole.lastIndexOf("</");
  return whole.slice(0, end) + others.map(inner).join("") + whole.slice(end);
}

/** The names a file gives its styles, stories and all else, each with one that no other file has. */
function namesOf(pkg: IdmlPackage, number: number, known: ReadonlyMap<string, string>): Map<string, string> {
  const names = new Map<string, string>();
  for (const xml of partsOf(pkg)) for (const [, id] of xml.matchAll(SELF)) if (id && !SHARED.test(id)) names.set(id, `${id}~${number}`);
  // A style may be named without its kind where another is based on it.
  for (const id of [...names.keys()]) {
    const short = /^\w+Style\/(\$ID\/.+)$/.exec(id)?.[1];
    if (short) names.set(short, `${short}~${number}`);
  }
  // The text names a font made of others as its maker did, who may have made another by that name for another file.
  for (const [name, whole] of fontsIn(pkg)) if ((known.get(name) ?? whole) !== whole) names.set(name, `${name}~${number}`);
  return names;
}

function renamed(pkg: IdmlPackage, names: ReadonlyMap<string, string>): IdmlPackage {
  const own = (xml: string): string => xml.replace(VALUES, (all, open?: string, value?: string, tag?: string, text?: string) => {
    const said = (value ?? text!).trim();
    // What is hidden under several conditions names them all.
    const several = said.split(" ");
    const name = names.get(value ?? said) ?? (several.length > 1 && several.every((one) => names.has(one)) ? several.map((one) => names.get(one)).join(" ") : undefined);
    return name === undefined ? all : `${open ?? tag}${name}`;
  });
  return {
    designmap: own(pkg.designmap), styles: own(pkg.styles), preferences: pkg.preferences,
    graphic: pkg.graphic && own(pkg.graphic), fonts: pkg.fonts && own(pkg.fonts),
    spreads: pkg.spreads.map(own), masters: pkg.masters.map(own),
    stories: new Map([...pkg.stories].map(([id, xml]) => [names.get(id) ?? id, own(xml)])),
  };
}

/**
 * Makes one IDML of the files of a book, in their order, so that it is read as if it had been set in one.
 * What two files call by the same name stays apart, but for the names that people gave styles.
 */
export async function joinIdml(files: Uint8Array[]): Promise<Uint8Array> {
  if (files.length === 1) return files[0]!;
  const known = new Map<string, string>();
  const all: IdmlPackage[] = [];
  for (const [i, file] of files.entries()) {
    const pkg = await openIdml(file);
    all.push(i ? renamed(pkg, namesOf(pkg, i + 1, known)) : pkg);
    for (const [name, whole] of fontsIn(pkg)) if (!known.has(name)) known.set(name, whole);
  }
  const zip = new JSZip();
  // Each page tells its file, as two files may have pages of the same number.
  const [spreads, masters] = [all.flatMap((one, i) => one.spreads.map((xml) => xml.replace(/<Page\b/g, `$& BookFile="${i + 1}"`))), all.flatMap((one) => one.masters)];
  // The pages are listed anew, under names of their own.
  const map = together(all.map(({ designmap }) => designmap.replace(/<(?:\w+:)?(?:Master)?Spread\b[^>]*\bsrc="[^"]*"[^>]*>/g, "")))!;
  const end = map.lastIndexOf("</");
  zip.file("designmap.xml", `${map.slice(0, end)}${masters.map((_, i) => `<MasterSpread src="MasterSpreads/${i}.xml"/>`).join("")}${spreads.map((_, i) => `<Spread src="Spreads/${i}.xml"/>`).join("")}${map.slice(end)}`);
  zip.file("Resources/Styles.xml", together(all.map(({ styles }) => styles))!);
  zip.file("Resources/Preferences.xml", all[0]!.preferences);
  const [graphic, fonts] = [together(all.map((one) => one.graphic)), together(all.map((one) => one.fonts))];
  if (graphic !== null) zip.file("Resources/Graphic.xml", graphic);
  if (fonts !== null) zip.file("Resources/Fonts.xml", fonts);
  masters.forEach((xml, i) => zip.file(`MasterSpreads/${i}.xml`, xml));
  spreads.forEach((xml, i) => zip.file(`Spreads/${i}.xml`, xml));
  for (const { stories } of all) for (const [id, xml] of stories) zip.file(`Stories/Story_${id}.xml`, xml);
  // Kept as long as the book is, and many times as large as it is.
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 1 } });
}
