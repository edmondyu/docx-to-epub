import styleStandard from "../epub/css/base/style-standard.css?raw";
import type { BlockName, Marker, RunContext } from "../types.js";

/** The class of the div each block marker opens. */
export const BLOCK_CLASS: Record<BlockName, string> = {
  poem: "poem",
  box: "box",
  summary: "bluesummary",
  intro: "intro",
  recipe: "recipe",
  quote: "quote",
  term: "term",
  doc: "doc",
  tip: "tip",
  colophon: "copyright",
};

type LineName = Extract<Marker, { kind: "line" }>["line"];

const LINES = new Map<string, LineName>([
  ["[newpage]", "newpage"],
  ["[kicker]", "kicker"],
  ["[keepimg]", "keepimg"],
  ["[hide-title]", "hide-title"],
  ["[plate-title]", "hide-title"],
  ["[gap]", "gap"],
]);

const classList = (spec: string): string[] => spec.split(/\s+/).filter(Boolean);

/**
 * Reads the marker of a paragraph's trimmed text.
 * Block and line markers must be the whole paragraph,
 * while `rest` is what follows a prefix marker.
 */
export function parseMarker(text: string): { marker: Marker | null; rest: string } {
  const block = /^\[(\/?)([a-z]+)\]$/.exec(text);
  if (block && Object.hasOwn(BLOCK_CLASS, block[2]!)) {
    const kind = block[1] ? "close" : "open";
    return { marker: { kind, block: block[2] as BlockName }, rest: "" };
  }

  const line = LINES.get(text);
  if (line) return { marker: { kind: "line", line }, rest: "" };
  const gap = /^\[gap:([^\]]*)\]$/.exec(text);
  if (gap) return { marker: { kind: "line", line: "gap", classes: classList(gap[1]!) }, rest: "" };

  const prefix = /^\[(tight|cap)\]\s*/.exec(text);
  const rest = prefix ? text.slice(prefix[0].length) : text;
  const name = prefix?.[1] as "tight" | "cap" | undefined;
  // A caption may carry classes of its own: [cap] [u:…] text.
  const utility = name === "tight" ? null : /^\[u:([^\]]*)\]\s*/.exec(rest);
  if (!name && !utility) return { marker: null, rest: text };
  return {
    marker: {
      kind: "prefix",
      prefix: name ?? "u",
      ...(utility && { classes: classList(utility[1]!) }),
    },
    rest: utility ? rest.slice(utility[0].length) : rest,
  };
}

let known: Set<string> | undefined;

/** Splits classes into those style-standard.css defines and those it does not. */
export function validGuideClasses(classes: string[]): { kept: string[]; dropped: string[] } {
  known ??= new Set(
    Array.from(styleStandard.matchAll(/\.([A-Za-z][A-Za-z0-9_-]*)\s*[,{]/g), (m) => m[1]!),
  );
  return {
    kept: classes.filter((name) => known!.has(name)),
    dropped: classes.filter((name) => !known!.has(name)),
  };
}

/** The classes style-standard.css defines, the others recorded for `guide-class-dropped`. */
export function guideClasses(classes: string[], ctx: Pick<RunContext, "droppedClasses">): string[] {
  const { kept, dropped } = validGuideClasses(classes);
  for (const name of dropped) ctx.droppedClasses.add(name);
  return kept;
}
