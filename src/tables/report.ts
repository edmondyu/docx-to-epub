import type { ReportItem, TableInfo } from "../types.js";
import type { CapturedTable, TableCapture } from "./capture.js";

/** A table and how it was set, for the report. */
export interface TableUse {
  info: TableInfo;
  captured: CapturedTable | undefined;
  hasNotes: boolean;
}

const LISTED_MAX = 10;
const SCREENSHOT = "也可在 Word 用這個表格的截圖取代它，並寫上替代文字，再重新上載";
const PROBLEMS: Record<NonNullable<CapturedTable["problem"]>, string> = {
  "no-text": `表格沒有文字，無法在 PDF 認出；${SCREENSHOT.replace("也可", "請")}`,
  "not-found": `PDF 內找不到這個表格；請用同一份稿重新另存 PDF。${SCREENSHOT}`,
  several: "PDF 內有幾個文字完全相同的表格，數目與 Word 不同，分不出是哪一個；請用同一份稿重新另存 PDF",
  differs: `這個表格的文字，與從 PDF 讀到的字不同；請用同一份稿重新另存 PDF。${SCREENSHOT}`,
  "not-clean": `PDF 內這個表格有 Word 沒有的內容，與旁邊的文字、圖片太近，或表格超出頁面，未能完整擷取；請核對兩份檔案是否同一份稿，把表格與旁邊的內容分開，並確保整個表格在頁面之內，再另存 PDF。${SCREENSHOT}`,
  "no-picture": `Word 的這個表格內有圖片，PDF 的表格內卻沒有；請核對圖片在 Word 能否正常顯示，再重新另存 PDF。${SCREENSHOT}`,
  "too-small": "表格欄數太多，在手機上字會太小，看不清楚；請在 Word 減少欄數，或把表格拆開，再另存 PDF",
};

/** Said of each table until a PDF is given. */
export const TABLE_PRESENT = "Word 內有表格，EPUB 會缺少這部分；請一併提供用同一份稿另存的 PDF，以擷取表格";

const nameOf = ({ number, opening }: TableInfo): string => `表 ${number}${opening ? `「${opening}」` : ""}`;
const listed = (lines: string[]): string => [...lines.slice(0, LISTED_MAX), ...(lines.length > LISTED_MAX ? [`另有 ${lines.length - LISTED_MAX} 處`] : [])].join("\n");

/** Why a table is missing from the EPUB, and what its author can do. */
function missing({ info, captured }: TableUse, capture: TableCapture | undefined): ReportItem {
  const rows = info.rowsProblem === null ? "；也可選擇改成分層列點" : "";
  const item = (code: string, message: string, ...detail: string[]): ReportItem => ({
    level: "red",
    code,
    message: message + rows,
    paragraph: info.paragraph,
    detail: [nameOf(info), ...detail].join("\n"),
  });
  if (!capture) return item("table-present", TABLE_PRESENT);
  if (!capture.hasText) return item("table-not-captured", "PDF 沒有文字，似是掃描檔，無法擷取表格；請在 Word 直接另存為 PDF");
  if (!captured?.problem) return item("table-not-captured", PROBLEMS["not-found"]);
  const differences = captured.differences.map(({ row, word, pdf }) => `第 ${row} 列：Word「${word}」，PDF「${pdf}」`);
  if (captured.problem === "no-picture") differences.push(`Word 有 ${captured.picturesInWord} 張圖片，PDF 找到 0 張`);
  const pages = captured.pages.length ? [`PDF 第 ${captured.pages.join("、")} 頁`] : [];
  return item("table-not-captured", PROBLEMS[captured.problem], ...pages, ...(differences.length ? [listed(differences)] : []));
}

export function tableItems(uses: TableUse[], capture: TableCapture | undefined): ReportItem[] {
  const items: ReportItem[] = uses.filter(({ info }) => info.shownAs === null).map((use) => missing(use, capture));
  const group = (level: "yellow" | "green", code: string, message: string, found: TableUse[]): void => {
    if (!found.length) return;
    items.push({ level, code, message, paragraph: found[0]!.info.paragraph, detail: listed(found.map(({ info }) => nameOf(info))) });
  };
  const pictured = uses.filter(({ info }) => info.shownAs === "pictures");
  group("green", "tables-pictured", `有 ${pictured.length} 個表格，已從 PDF 擷取成圖片，替代文字寫有表格的全部文字`, pictured);
  group("yellow", "table-text-small", "表格的字在手機上會較小，讀者要放大圖片才看得清楚；如想字大一些，請在 Word 減少欄數，二至三欄的表格也可選擇改成分層列點", pictured.filter(({ captured }) => captured?.isSmall));
  group("yellow", "table-cell-split", "表格的合併格跨了兩頁，圖中會多一條橫線；請在 Word 把表格移到同一頁，再另存 PDF", pictured.filter(({ captured }) => captured?.isCellSplit));
  const fewer = pictured.filter(({ captured }) => captured && (captured.picturesFound ?? 0) < captured.picturesInWord);
  if (fewer.length) {
    items.push({
      level: "yellow",
      code: "table-pictures-fewer",
      message: "表格內的圖片，未能在 PDF 全部找到，可能有遺漏，也可能只是圖片相連或是用線條繪畫；請看預覽核對",
      paragraph: fewer[0]!.info.paragraph,
      detail: listed(fewer.map(({ info, captured }) => `${nameOf(info)}：Word 有 ${captured!.picturesInWord} 張，${captured!.picturesFound === null ? "PDF 的數目未能核對" : `PDF 找到 ${captured!.picturesFound} 張`}`)),
    });
  }
  group("yellow", "table-notes", "表格內有註腳，註號已列在圖後；圖中的號碼來自 PDF，可能與電子書的不同，請核對", pictured.filter(({ hasNotes }) => hasNotes));
  group("yellow", "tables-as-rows", "已按選擇把表格改成分層列點，請核對是否看得明白", uses.filter(({ info }) => info.shownAs === "rows"));
  if (capture?.missingParagraphs.length && pictured.length) {
    items.push({
      level: "yellow",
      code: "pdf-text-differs",
      message: "Word 有些段落，在 PDF 讀到的字不同，PDF 可能是另一個版本，也可能只是字型令 PDF 的字讀錯；表格的文字已核對相同，請確認表格是最新的",
      detail: listed(capture.missingParagraphs.map((text) => Array.from(text).slice(0, 40).join(""))),
    });
  }
  return items;
}
