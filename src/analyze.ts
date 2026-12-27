import type { Element, Node } from "@xmldom/xmldom";
import { captionAlts } from "./build/alt-captions.js";
import { bodyParagraphs, docxBody, outerTables, startsFile } from "./docx/body.js";
import { unwrapFrames } from "./docx/frames.js";
import { stripHidden } from "./docx/hidden.js";
import { structureLabels } from "./build/structure.js";
import { headingReport } from "./heading-report.js";
import { openDocx } from "./docx/package.js";
import { stripContents } from "./docx/contents.js";
import { stripDirectionMarks } from "./docx/direction.js";
import { unwrapSdt } from "./docx/sdt.js";
import { StyleResolver } from "./docx/styles.js";
import { titleChapters } from "./docx/title-chapters.js";
import { droppedNumbering, unsupportedContent } from "./docx/unsupported.js";
import {
  A,
  VML,
  W,
  ancestor,
  contentElements,
  inOutsideContent,
  isNs,
  isPageBreak,
  isW,
  leafText,
  paraStyleId,
  wAttr,
  wChild,
} from "./docx/xml.js";
import { TABLE_PRESENT } from "./tables/report.js";
import type {
  AnalyzeResult,
  DocxPackage,
  HiddenRemoval,
  HiddenResult,
  ParaInfo,
  ReportItem,
  StructureLabel,
} from "./types.js";

const paragraphsOf = (root: Element): Element[] => Array.from(root.getElementsByTagNameNS(W, "p"));

/** The runs of the paragraph's own content, less a ruby annotation. */
const ownRuns = (p: Element): Element[] =>
  [...contentElements(p)].filter((element) => isW(element, "r") && !ancestor(element, "rt"));

function runText(run: Element): string {
  let text = "";
  for (let child = run.firstChild; child; child = child.nextSibling) {
    const leaf = leafText(child);
    if (leaf !== null) text += leaf;
    else if (isW(child, "cr")) text += "\n";
    // Page and column breaks are layout, not text.
    // Unlike the builder's isLineBreak, a w:type it does not know is no break either.
    else if (isW(child, "br") && (wAttr(child as Element, "type") ?? "textWrapping") === "textWrapping") {
      text += "\n";
    }
  }
  return text;
}

/** Whether the run holds a picture, DrawingML or VML. */
function hasPicture(run: Element): boolean {
  for (const element of contentElements(run)) {
    if (isNs(element, A, "blip") || isNs(element, VML, "imagedata")) return true;
  }
  return false;
}

function paraInfo(p: Element, index: number, styles: StyleResolver): ParaInfo {
  const pPr = wChild(p, "pPr");
  const styleId = paraStyleId(p);
  const runs = ownRuns(p).map((element) => ({ element, text: runText(element) }));
  const visible = runs.filter((run) => run.text.trim()).map((run) => wChild(run.element, "rPr"));
  const size = visible.length ? styles.runValue(visible[0]!, styleId, "sz") : null;
  const jc = styles.paragraphProperty(pPr, styleId, "jc");

  return {
    index,
    text: runs.map((run) => run.text).join(""),
    styleId,
    styleName: styles.nameOf(styleId),
    headingLevel: styles.headingLevel(styleId),
    fontSizePt: size === null ? null : Number(size) / 2,
    bold: visible.length > 0 && visible.every((rPr) => styles.toggle(rPr, styleId, "b")),
    centered: wAttr(jc, "val") === "center",
    pageBreakBefore:
      styles.pageBreakBefore(p) ||
      runs.some((run) => Array.from(run.element.childNodes).some(isPageBreak)),
    inTable: ancestor(p, "tbl") !== null,
    hasImage: runs.some(({ element }) => hasPicture(element)),
  };
}

/** The body's text boxes, each counted once: not a copy in an unread branch, a removed one, nor a box inside another. */
const textBoxes = (body: Element): Element[] =>
  Array.from(body.getElementsByTagNameNS(W, "txbxContent")).filter((box) => !inOutsideContent(box));

/**
 * Reports what stripHidden did, against `ParaInfo.index`.
 * `locate` turns its paragraph position into that index.
 * Web-hidden text is left to `reportWebHidden`.
 */
function reportHidden(
  report: ReportItem[],
  { removals, keptHiddenMarks }: HiddenResult,
  locate: (position: number) => number | undefined,
  source = "",
): void {
  for (const { kind, paragraph, chars, preview } of removals) {
    if (kind !== "vanish") continue;
    report.push({
      level: "yellow",
      code: "hidden-text-removed",
      message: "已移除 Word 內的隱藏文字，請確認",
      paragraph: locate(paragraph),
      detail: `${source}${chars} 字：${preview}`,
    });
  }
  for (const position of keptHiddenMarks) {
    report.push({
      level: "yellow",
      code: "hidden-paragraph-mark-kept",
      message: "段落標記設為隱藏，但段內有可見內容，已保留",
      paragraph: locate(position),
    });
  }
}

/** A Word table of contents web-hides every page number, too many to list one by one. */
function reportWebHidden(report: ReportItem[], removals: HiddenRemoval[]): void {
  const webHidden = removals.filter((removal) => removal.kind === "webHidden");
  if (!webHidden.length) return;
  const chars = webHidden.reduce((sum, removal) => sum + removal.chars, 0);
  report.push({
    level: "yellow",
    code: "hidden-toc-page-numbers-removed",
    message: "已移除目錄頁碼等網頁隱藏文字",
    detail: `${webHidden.length} 處，共 ${chars} 字`,
  });
}

export async function analyze(docx: Uint8Array | ArrayBuffer): Promise<AnalyzeResult> {
  return analyzePackage(await openDocx(docx, { media: false }));
}

/** As `analyze`, on an opened package whose `structure` settles some headings, which it leaves through stripContents, unwrapSdt, unwrapFrames and stripHidden. */
export function analyzePackage(pkg: DocxPackage, structure: StructureLabel[] = []): AnalyzeResult {
  const styles = new StyleResolver(pkg.styles);
  const body = docxBody(pkg);

  const contents = stripContents(body, styles, startsFile);
  stripDirectionMarks(body);
  unwrapSdt(body);
  unwrapFrames(body, styles);
  const original = paragraphsOf(body);
  const hidden = stripHidden(body, styles);
  const elements = bodyParagraphs(body);
  const paragraphs = elements.map((p, index) => paraInfo(p, index, styles));
  const titles = titleChapters(elements, styles, (_, i) => paragraphs[i]!.text);
  for (const index of titles.chapters) paragraphs[index]!.headingLevel = 1;
  const indexOf = new Map(elements.map((p, index) => [p, index]));

  // A removed paragraph maps to the next surviving one, else to the last.
  const locate = (position: number): number | undefined => {
    for (const p of original.slice(position)) {
      const index = indexOf.get(p);
      if (index !== undefined) return index;
    }
    return paragraphs.at(-1)?.index;
  };

  const report: ReportItem[] = [];
  if (contents.length) {
    report.push({
      level: "green",
      code: "word-contents-removed",
      message: `已移除 Word 自動產生的目錄（${contents.length} 行），由電子書目錄代替`,
      detail: contents.map((line) => line.replace(/\s+/g, " ")).join("\n"),
    });
  }
  reportHidden(report, hidden, locate);
  const removals = [...hidden.removals];

  const footnotes = pkg.footnotes?.documentElement;
  if (footnotes) {
    unwrapSdt(footnotes);
    stripDirectionMarks(footnotes);
    const notes = paragraphsOf(footnotes).map((p) => wAttr(ancestor(p, "footnote"), "id"));
    const references = new Map(
      Array.from(body.getElementsByTagNameNS(W, "footnoteReference"), (reference) => [
        wAttr(reference, "id"),
        ancestor(reference, "p"),
      ]),
    );
    const locateNote = (position: number): number | undefined => {
      const p = references.get(notes[position] ?? null);
      return p ? indexOf.get(p) : undefined;
    };
    const noteHidden = stripHidden(footnotes, styles);
    reportHidden(report, noteHidden, locateNote, "腳註 ");
    removals.push(...noteHidden.removals);
  }
  reportWebHidden(report, removals);

  for (const table of outerTables(body)) {
    const first = paragraphsOf(table).find((p) => indexOf.has(p));
    report.push({
      level: "red",
      code: "table-present",
      message: TABLE_PRESENT,
      paragraph: first && indexOf.get(first),
    });
  }

  for (const box of textBoxes(body)) {
    const anchor = ancestor(box, "p");
    report.push({
      level: "red",
      code: "textbox-present",
      message: "Word 內有文字方塊，第一版不支援，請改用代製服務",
      paragraph: anchor ? indexOf.get(anchor) : undefined,
    });
  }

  // An element outside any paragraph, such as an altChunk, is placed at the next paragraph.
  const locateElement = (element: Element): number | undefined => {
    for (let node: Node | null = element; node; node = node.parentNode) {
      const index = indexOf.get(node as Element);
      if (index !== undefined) return index;
    }
    for (let next = element.nextSibling; next; next = next.nextSibling) {
      if (next.nodeType !== 1) continue;
      const first = [next as Element, ...paragraphsOf(next as Element)].find((p) => indexOf.has(p));
      if (first) return indexOf.get(first);
    }
    return paragraphs.at(-1)?.index;
  };
  const notes = { footnotes: footnotes ?? null, endnotes: pkg.endnotes?.documentElement ?? null };
  report.push(...unsupportedContent(body, notes, locateElement));
  report.push(...droppedNumbering(elements, paragraphs, styles, pkg.numbering));

  const outline = paragraphs.flatMap(({ index, headingLevel, text }) =>
    headingLevel && text.trim() ? [{ index, level: headingLevel, text }] : [],
  );
  const inTable = paragraphs.map((para) => para.inTable);
  // The builder reports the labels it leaves aside.
  const headings = headingReport(paragraphs, titles.unsure, structureLabels(structure, elements, inTable, pkg, []));
  report.push(...headings.items);

  return { paragraphs, outline: outline as AnalyzeResult["outline"], headingsConsistent: headings.isConsistent, captionAlts: captionAlts(elements, inTable, pkg, styles), report };
}
