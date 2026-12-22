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

export interface ParaInfo {
  /**
   * Position among the body's paragraphs, those in tables included,
   * after content controls and hidden text are removed.
   */
  index: number;
  text: string;
  styleId: string;
  styleName: string;
  headingLevel: 0 | 1 | 2 | 3;
  fontSizePt: number | null;
  bold: boolean;
  centered: boolean;
  pageBreakBefore: boolean;
  inTable: boolean;
  hasImage: boolean;
}

export interface ReportItem {
  level: "red" | "yellow" | "green";
  code: string;
  message: string;
  paragraph?: number;
  chapter?: string;
  detail?: string;
}

export interface AnalyzeResult {
  paragraphs: ParaInfo[];
  outline: { index: number; level: 1 | 2 | 3; text: string }[];
  headingsConsistent: boolean;
  report: ReportItem[];
}
