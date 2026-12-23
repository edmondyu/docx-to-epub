import { EpubCheck } from "@likecoin/epubcheck-ts";
import type { ReportItem } from "./types.js";

/** The part of an epubcheck message the report uses. */
export interface EpubcheckMessage {
  id: string;
  severity: string;
  message: string;
  location?: { path: string; line?: number };
}

function where(location: EpubcheckMessage["location"]): string {
  if (!location) return "";
  return `（${location.path}${location.line === undefined ? "" : `:${location.line}`}）`;
}

/** Errors and fatals are red, warnings yellow; usage and info messages are left out. */
export function epubcheckItems(messages: EpubcheckMessage[]): ReportItem[] {
  return messages.flatMap((m): ReportItem[] => {
    const detail = `${m.id} ${m.message}${where(m.location)}`;
    if (m.severity === "error" || m.severity === "fatal") {
      return [{ level: "red", code: "epubcheck-error", message: "EPUB 檢查有錯誤，書不能上架", detail }];
    }
    if (m.severity === "warning") {
      return [{ level: "yellow", code: "epubcheck-warning", message: "EPUB 檢查有警告，請確認", detail }];
    }
    return [];
  });
}

export async function validateEpub(epub: Uint8Array): Promise<ReportItem[]> {
  const result = await EpubCheck.validate(epub);
  return epubcheckItems(result.messages);
}
