import essays from "../../rules/examples/essays-preface-afterword.json";
import novel from "../../rules/examples/novel-unstyled-chapters.json";
import styledNovel from "../../rules/examples/styled-novel-short-lines.json";
import contentsPage from "../../rules/examples/typed-contents-page.json";
import prompt from "../../rules/structure.md?raw";
import { CHAPTER_WORDING } from "./chapter-numbers.js";
import { STRUCTURE_ROLES, type ParaInfo, type StructureLabel } from "../types.js";

export type { ParaInfo, StructureLabel } from "../types.js";
export {
  chapterNumber,
  isEndMark,
  isNumberedTitle,
  parseChineseNumber,
  reviewChapterNumbers,
  type ChapterGap,
  type ChapterNumber,
  type ChapterNumberReview,
  type HeadingLevel,
} from "./chapter-numbers.js";

export {
  PICTURE_PROMPT,
  PICTURE_RESPONSE_SCHEMA,
  PICTURE_TEXT_MAX,
  parsePictureResponse,
  pictureContents,
  type PictureItem,
  type PictureJudgement,
  type PictureKind,
} from "./pictures.js";
export {
  DESCRIPTION_PROMPT,
  DESCRIPTION_RESPONSE_SCHEMA,
  descriptionContents,
  parseDescriptionResponse,
  type PictureDescriptions,
} from "./descriptions.js";
export { findUnnumberedHeadings } from "./unnumbered-headings.js";

/** A heading the manuscript already styles, as in `AnalyzeResult.outline`. */
export interface KnownHeading {
  index: number;
  level: number;
  text: string;
}

export interface StructureExample {
  /** The manuscript's styled headings, when it has any. */
  headings?: KnownHeading[];
  paragraphs: ParaInfo[];
  labels: StructureLabel[];
}

// JSON imports widen `headingLevel` and `role`, which the tests check against the data.
export const STRUCTURE_EXAMPLES = [novel, essays, contentsPage, styledNovel] as StructureExample[];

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

/** The model's input for a batch, headed by the whole manuscript's styled headings when it has any. */
export function toStructureContents(paragraphs: ParaInfo[], headings: KnownHeading[] = []): string {
  const lines = toPromptLines(paragraphs);
  if (!headings.length) return lines;
  const known = headings.map(({ index, level, text }) =>
    [index, level, escapeField(Array.from(text).slice(0, 80).join(""))].join("|"),
  );
  return ["全書已有的標題：", ...known, "", "要判斷的段落：", lines].join("\n");
}

/** The instructions for a model that labels a manuscript's headings from `toStructureContents`. */
export const STRUCTURE_PROMPT: string = [
  prompt.trimEnd(),
  "## 例子",
  ...STRUCTURE_EXAMPLES.map(
    ({ headings, paragraphs, labels }, i) =>
      `### 例子 ${i + 1}\n\n輸入：\n\n\`\`\`\n${toStructureContents(paragraphs, headings)}\n\`\`\`\n\n回覆：\n\n\`\`\`json\n${JSON.stringify({ labels })}\n\`\`\``,
  ),
].join("\n\n");

const SENTENCE_END = /[。！？!?…⋯，；]["'」』”’）)]*$/;

/** The size most of the text is set in, null when no size is known. */
function bodySize(paragraphs: ParaInfo[]): number | null {
  const tally = new Map<number, number>();
  for (const { fontSizePt, text } of paragraphs) {
    if (fontSizePt !== null) tally.set(fontSizePt, (tally.get(fontSizePt) ?? 0) + text.length);
  }
  return [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/**
 * Drops the heading labels a model gave to plain sentences:
 * unstyled, set like the body text, opening no page, and ending as a sentence does.
 */
export function dropSentenceHeadings(labels: StructureLabel[], paragraphs: ParaInfo[]): StructureLabel[] {
  const size = bodySize(paragraphs);
  const positions = new Map(paragraphs.map((p, position) => [p.index, position]));
  return labels.filter(({ index, role }) => {
    const position = positions.get(index);
    if (role === "body" || position === undefined) return true;
    const para = paragraphs[position]!;
    const previous = paragraphs[position - 1];
    const text = para.text.trim();
    const opensPage = para.pageBreakBefore || (previous?.pageBreakBefore === true && !previous.text.trim());
    const isSetApart =
      para.headingLevel > 0 || para.bold || para.centered || opensPage || (para.fontSizePt ?? size) !== size;
    return isSetApart || CHAPTER_WORDING.test(text) || !SENTENCE_END.test(text);
  });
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
