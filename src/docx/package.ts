import JSZip from "jszip";
import type { Document } from "@xmldom/xmldom";
import type { DocxPackage } from "../types.js";
import { parseXml } from "./xml.js";

export interface Relationship {
  id: string;
  type: string;
  target: string;
  external: boolean;
}

/** A target URI, relative to the part `source` that declares it, as a zip path. */
export const resolvePath = (source: string, target: string): string =>
  decodeURIComponent(new URL(target, `file:///${source}`).pathname.slice(1));

export async function readXml(zip: JSZip, path: string | undefined): Promise<Document | null> {
  const file = path === undefined ? null : zip.file(path);
  return file ? parseXml(await file.async("string")) : null;
}

export async function readRels(zip: JSZip, source: string): Promise<Relationship[]> {
  const relsPath = source.replace(/[^/]*$/, (name) => `_rels/${name}.rels`);
  const xml = await readXml(zip, relsPath);
  return Array.from(xml?.getElementsByTagName("Relationship") ?? [], (rel) => {
    const target = rel.getAttribute("Target") ?? "";
    const external = rel.getAttribute("TargetMode") === "External";
    return {
      id: rel.getAttribute("Id") ?? "",
      type: rel.getAttribute("Type") ?? "",
      target: external ? target : resolvePath(source, target),
      external,
    };
  });
}

export const targetOfType = (rels: Relationship[], type: string): string | undefined =>
  rels.find((rel) => rel.type.endsWith(`/${type}`))?.target;

/** The main document and its relationships. */
export async function readMain(zip: JSZip): Promise<{ document: Document; rels: Relationship[] }> {
  const main = targetOfType(await readRels(zip, ""), "officeDocument") ?? "word/document.xml";
  const document = await readXml(zip, main);
  if (!document) throw new Error(`Not a Word document: ${main} is missing`);
  return { document, rels: await readRels(zip, main) };
}

/** `media: false` leaves the images unread, as only the builder needs their bytes. */
export async function openDocx(
  data: Uint8Array | ArrayBuffer,
  { media: withMedia = true }: { media?: boolean } = {},
): Promise<DocxPackage> {
  const zip = await JSZip.loadAsync(data);
  const { document, rels } = await readMain(zip);
  const media = new Map<string, Uint8Array>();
  for (const { type, target } of rels) {
    const file = withMedia && type.endsWith("/image") ? zip.file(target) : null;
    if (file) media.set(target, await file.async("uint8array"));
  }

  const footnotes = targetOfType(rels, "footnotes");
  const byId = (list: Relationship[]): Map<string, string> => new Map(list.map((rel) => [rel.id, rel.target]));
  return {
    document,
    styles: await readXml(zip, targetOfType(rels, "styles")),
    numbering: await readXml(zip, targetOfType(rels, "numbering")),
    footnotes: await readXml(zip, footnotes),
    endnotes: await readXml(zip, targetOfType(rels, "endnotes")),
    rels: byId(rels),
    footnoteRels: byId(footnotes === undefined ? [] : await readRels(zip, footnotes)),
    media,
  };
}
