import type { Element } from "@xmldom/xmldom";
import { STRUCTURE_ROLES } from "../types.js";
import type { DocxPackage, ReportItem, StructureLabel } from "../types.js";
import { paragraphImages } from "./images.js";
import { paragraphText } from "./runs.js";

/**
 * The labels the build can apply, by paragraph index; each other one is reported, never guessed at.
 * A label must name a known role and a body paragraph outside tables that holds text.
 */
export function structureLabels(
  structure: StructureLabel[],
  elements: Element[],
  inTable: boolean[],
  pkg: DocxPackage,
  review: ReportItem[],
): Map<number, StructureLabel["role"]> {
  const labels = new Map<number, StructureLabel["role"]>();
  for (const { index, role } of structure) {
    const valid = Number.isInteger(index) && index >= 0 && index < elements.length;
    const p = valid ? elements[index]! : null;
    const reason = !(STRUCTURE_ROLES as readonly string[]).includes(role)
      ? "不明的角色"
      : !p
        ? "沒有這個段落"
        : inTable[index]
          ? "表格內的段落"
          : !paragraphText(p).trim() && paragraphImages(p, pkg).length
            ? "只有圖片的段落"
            : labels.has(index)
              ? "重複的標記"
              : null;
    if (reason === null) {
      labels.set(index, role);
      continue;
    }
    // Such a paragraph heads nothing anyway, so there is nothing for the author to look at.
    if (role === "body" && p && !labels.has(index)) continue;
    review.push({
      level: "yellow",
      code: "structure-label-ignored",
      message: "有章節結構標記無法套用，已略去",
      paragraph: valid ? index : undefined,
      detail: `index ${String(index)}, role ${String(role)}：${reason}`,
    });
  }
  return labels;
}
