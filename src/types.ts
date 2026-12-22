import type { Document } from "@xmldom/xmldom";

export interface DocxPackage {
  document: Document;
  styles: Document | null;
  numbering: Document | null;
  footnotes: Document | null;
  /** Main document relationships: id to zip path, or to the URL when external. */
  rels: Map<string, string>;
  /** Images of the main document, keyed by zip path. */
  media: Map<string, Uint8Array>;
}
