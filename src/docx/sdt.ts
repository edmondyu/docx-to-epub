import type { Element } from "@xmldom/xmldom";
import { W, wChild } from "./xml.js";

/**
 * Dissolves every content control under `root` into its own content, in place,
 * and returns how many there were.
 * Google Docs exports park whole paragraphs, tables and runs in them,
 * which a walk over direct children would silently skip.
 */
export function unwrapSdt(root: Element): number {
  const controls = Array.from(root.getElementsByTagNameNS(W, "sdt"));
  // Document order lists a control before those inside it, so go backwards.
  for (const control of controls.reverse()) {
    const parent = control.parentNode!;
    for (const child of Array.from(wChild(control, "sdtContent")?.childNodes ?? [])) {
      parent.insertBefore(child, control);
    }
    parent.removeChild(control);
  }
  return controls.length;
}
