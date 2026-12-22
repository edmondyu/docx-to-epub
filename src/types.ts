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

export interface HiddenRemoval {
  kind: "vanish" | "webHidden";
  /** Position among the w:p elements of the stripped root, counted before any removal. */
  paragraph: number;
  chars: number;
  /** The first 20 characters removed. */
  preview: string;
}

export interface HiddenResult {
  removals: HiddenRemoval[];
  /** Paragraphs whose mark is hidden, kept for their visible content. */
  keptHiddenMarks: number[];
}
