import essays from "../../rules/examples/essays-preface-afterword.json";
import novel from "../../rules/examples/novel-unstyled-chapters.json";
import contentsPage from "../../rules/examples/typed-contents-page.json";
import prompt from "../../rules/structure.md?raw";
import { STRUCTURE_ROLES, type ParaInfo, type StructureLabel } from "../types.js";

export type { ParaInfo, StructureLabel } from "../types.js";

export interface StructureExample {
  paragraphs: ParaInfo[];
  labels: StructureLabel[];
}

/** The instructions for a model that labels a manuscript's headings from `toPromptLines`. */
export const STRUCTURE_PROMPT: string = prompt;

// JSON imports widen `headingLevel` and `role`, which the tests check against the data.
export const STRUCTURE_EXAMPLES = [novel, essays, contentsPage] as StructureExample[];

/**
 * The shape of the model's reply, for Vertex AI's `responseSchema`,
 * so only the OpenAPI subset it accepts: no `$schema`, `additionalProperties` or `oneOf`.
 */
export const STRUCTURE_RESPONSE_SCHEMA: object = {
  type: "object",
  properties: {
    labels: {
      type: "array",
      items: {
        type: "object",
        properties: {
          index: { type: "integer", description: "The paragraph's index, as given" },
          role: { type: "string", enum: [...STRUCTURE_ROLES] },
          reason: { type: "string", description: "Why, in one short sentence" },
        },
        required: ["index", "role", "reason"],
      },
    },
  },
  required: ["labels"],
};

// The backslash goes first, so a literal \n in the text stays distinct from a line break.
const escapeField = (value: string): string =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\r\n|[\r\n\u2028\u2029]/g, "\\n");

const flag = (value: boolean): string => (value ? "1" : "0");

/** One `index|style|size|bold|center|break|text` line per paragraph, its text cut to `maxChars`. */
export function toPromptLines(paragraphs: ParaInfo[], maxChars = 80): string {
  return paragraphs
    .map((p) =>
      [
        p.index,
        escapeField(p.styleName || p.styleId),
        p.fontSizePt ?? "-",
        flag(p.bold),
        flag(p.centered),
        flag(p.pageBreakBefore),
        // By code point, so a surrogate pair is never cut in half.
        escapeField(Array.from(p.text).slice(0, maxChars).join("")),
      ].join("|"),
    )
    .join("\n");
}

/** Batches of at most `size` paragraphs, each repeating the last `overlap` of the one before. */
export function chunkParagraphs(paragraphs: ParaInfo[], size = 400, overlap = 20): ParaInfo[][] {
  if (!Number.isInteger(size) || !Number.isInteger(overlap) || overlap < 0 || overlap >= size) {
    throw new RangeError("size and overlap must be integers, with 0 <= overlap < size");
  }
  const chunks: ParaInfo[][] = [];
  for (let start = 0; start < paragraphs.length; start += size - overlap) {
    chunks.push(paragraphs.slice(start, start + size));
    if (start + size >= paragraphs.length) break;
  }
  return chunks;
}

function parseJson(raw: string): unknown {
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(raw.trim());
  try {
    return JSON.parse(fenced?.[1] ?? raw);
  } catch {
    return null;
  }
}

const isRole = (role: unknown): role is StructureLabel["role"] =>
  (STRUCTURE_ROLES as readonly unknown[]).includes(role);

/**
 * The usable labels of a model's reply, as an object or its JSON text.
 * Never throws: a bad reply means no labels, and the last label of an index wins.
 */
export function parseStructureResponse(raw: unknown, validIndexes: Set<number>): StructureLabel[] {
  const reply = typeof raw === "string" ? parseJson(raw) : raw;
  const items = (reply as { labels?: unknown } | null | undefined)?.labels;
  if (!Array.isArray(items)) return [];
  const labels = new Map<number, StructureLabel>();
  for (const item of items as unknown[]) {
    const { index, role, reason } = (item ?? {}) as Record<string, unknown>;
    if (typeof index !== "number" || !validIndexes.has(index) || !isRole(role)) continue;
    labels.set(index, typeof reason === "string" ? { index, role, reason } : { index, role });
  }
  return [...labels.values()];
}
