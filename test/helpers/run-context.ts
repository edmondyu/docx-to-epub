import { openDocx } from "../../src/docx/package.js";
import { StyleResolver } from "../../src/docx/styles.js";
import { wChild } from "../../src/docx/xml.js";
import { bodyParagraphs } from "../../src/docx/body.js";
import type { RunContext } from "../../src/types.js";
import { makeDocx, type DocSpec } from "./make-docx.js";

/** A built document's paragraphs, with a context whose footnote collector is a stub. */
export async function load(spec: DocSpec) {
  const pkg = await openDocx(await makeDocx(spec));
  const ctx: RunContext = {
    styles: new StyleResolver(pkg.styles),
    dominantFont: "m",
    footnotes: { ref: (id) => `<sup>[${id}]</sup>` },
    colours: new Set(),
    links: new Map(),
    linkIssues: [],
    droppedClasses: new Set(),
  };
  const paragraphs = bodyParagraphs(wChild(pkg.document.documentElement, "body")!);
  return { pkg, ctx, paragraphs };
}
