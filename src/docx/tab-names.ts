import type { Element } from "@xmldom/xmldom";
import { paragraphText } from "../build/runs.js";
import { styleHeadingKind, type StyleResolver } from "./styles.js";
import { carriesMore } from "./contents.js";
import { ancestor, paraStyleId } from "./xml.js";

/** The name Google Docs gives a document's tab, exported as a heading above its text. */
const TAB_NAME = /^(?:分頁|标签页|Tab)\s*\d+$/i;

/** Whether a paragraph is such a name and nothing else: in the body text those words may be the author's own. */
export const isTabName = (p: Element, styles: StyleResolver): boolean =>
  TAB_NAME.test(paragraphText(p).trim()) && styleHeadingKind(styles, paraStyleId(p)) !== null && !ancestor(p, "tbl") && !carriesMore(p);
