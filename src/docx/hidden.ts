import type { Element } from "@xmldom/xmldom";
import type { HiddenRemoval, HiddenResult } from "../types.js";
import type { StyleResolver } from "./styles.js";
import { W, wAttr, wChild, wText, wToggle } from "./xml.js";

const PREVIEW_LENGTH = 20;
const PICTURES = ["drawing", "pict", "object"];

/** The effective toggle: run, character style, paragraph style, then docDefaults. */
function isHidden(rPr: Element | null, pStyle: string, styles: StyleResolver, prop: string): boolean {
  const rStyle = wAttr(wChild(rPr, "rStyle"), "val");
  return (
    wToggle(rPr, prop) ??
    (rStyle === null ? null : styles.characterFlag(rStyle, prop)) ??
    styles.flag(pStyle, prop) ??
    styles.defaultFlag(prop)
  );
}

function removal(kind: HiddenRemoval["kind"], paragraph: number, text: string): HiddenRemoval {
  const chars = Array.from(text);
  return { kind, paragraph, chars: chars.length, preview: chars.slice(0, PREVIEW_LENGTH).join("") };
}

/**
 * Removes the text Word hides from the body or footnotes under `root`, in place.
 * A hidden paragraph mark only hides the mark,
 * so its paragraph goes only when nothing visible is left in it.
 */
export function stripHidden(root: Element, styles: StyleResolver): HiddenResult {
  const removals: HiddenRemoval[] = [];
  const keptHiddenMarks: number[] = [];

  Array.from(root.getElementsByTagNameNS(W, "p")).forEach((p, index) => {
    const pPr = wChild(p, "pPr");
    const pStyle = wAttr(wChild(pPr, "pStyle"), "val") ?? "";
    let vanished = "";
    let webHidden = "";
    for (const run of Array.from(p.getElementsByTagNameNS(W, "r"))) {
      const rPr = wChild(run, "rPr");
      if (isHidden(rPr, pStyle, styles, "vanish")) vanished += wText(run);
      else if (isHidden(rPr, pStyle, styles, "webHidden")) webHidden += wText(run);
      else continue;
      run.parentNode!.removeChild(run);
    }
    if (vanished.trim()) removals.push(removal("vanish", index, vanished));
    if (webHidden) removals.push(removal("webHidden", index, webHidden));

    const mark = wChild(pPr, "rPr");
    if (!wToggle(mark, "vanish") && !wToggle(mark, "specVanish")) return;
    const visible =
      wText(p).trim() || PICTURES.some((name) => p.getElementsByTagNameNS(W, name).length);
    if (visible) keptHiddenMarks.push(index);
    else p.parentNode!.removeChild(p);
  });

  return { removals, keptHiddenMarks };
}
