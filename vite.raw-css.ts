import { readFileSync } from "node:fs";
import type { Plugin } from "vite";

const COMMENT_OR_STRING = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\*[\s\S]*?\*\//g;

/** The CSS without its comments, quoted strings left alone. */
export const stripCssComments = (css: string): string =>
  css.replace(COMMENT_OR_STRING, (_match, quoted: string | undefined) => quoted ?? "").replace(/\n\s*\n(?:\s*\n)+/g, "\n\n");

/**
 * Loads `?raw` CSS without its comments, so the internal notes the copied sheets carry
 * reach neither the package nor the books built with it.
 */
export function rawCssWithoutComments(): Plugin {
  return {
    name: "raw-css-without-comments",
    enforce: "pre",
    load(id) {
      const [path, query] = id.split("?");
      if (query !== "raw" || !path?.endsWith(".css")) return null;
      return `export default ${JSON.stringify(stripCssComments(readFileSync(path, "utf8")))};`;
    },
  };
}
