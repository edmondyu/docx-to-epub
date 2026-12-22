import type { Document } from "@xmldom/xmldom";
import type { FootnoteCollector } from "./build/footnotes.js";
import type { StyleResolver } from "./docx/styles.js";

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

/** The three-font palette: 明體, 黑體 and 楷體, as in the guide's mfont/gfont/kfont. */
export type FontClass = "m" | "g" | "k";

export interface RunContext {
  styles: StyleResolver;
  /** The body font, whose runs get no font class. */
  dominantFont: FontClass;
  footnotes: FootnoteCollector;
  /** Inline colours as RRGGBB, which are not output, for `inline-colour-dropped`. */
  colours: Set<string>;
  /** [u:] and [gap:] classes that style-standard.css does not define. */
  droppedClasses: Set<string>;
}

export type BlockName =
  | "poem"
  | "box"
  | "summary"
  | "intro"
  | "recipe"
  | "quote"
  | "term"
  | "doc"
  | "tip"
  | "colophon";

export type Marker =
  | { kind: "open" | "close"; block: BlockName }
  | { kind: "prefix"; prefix: "tight" | "cap" | "u"; classes?: string[] }
  | {
      kind: "line";
      line: "newpage" | "kicker" | "keepimg" | "hide-title" | "gap";
      classes?: string[];
    };
