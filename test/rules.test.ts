import { describe, expect, it } from "vitest";
import {
  STRUCTURE_EXAMPLES,
  STRUCTURE_PROMPT,
  STRUCTURE_RESPONSE_SCHEMA,
  chunkParagraphs,
  parseStructureResponse,
  toPromptLines,
} from "../src/rules/index.js";
import type { ParaInfo } from "../src/types.js";

const para = (index: number, overrides: Partial<ParaInfo> = {}): ParaInfo => ({
  index,
  text: `段落 ${index}`,
  styleId: "a",
  styleName: "Normal",
  headingLevel: 0,
  fontSizePt: 12,
  bold: false,
  centered: false,
  pageBreakBefore: false,
  inTable: false,
  hasImage: false,
  ...overrides,
});

describe("toPromptLines", () => {
  it("writes one line per paragraph with its format", () => {
    const lines = toPromptLines([
      para(0, { text: "第一章", fontSizePt: 16.5, bold: true, centered: true, pageBreakBefore: true }),
      para(1, { text: "", fontSizePt: null, styleName: "", styleId: "x1" }),
    ]);
    expect(lines).toBe("0|Normal|16.5|1|1|1|第一章\n1|x1|-|0|0|0|");
  });

  it("truncates to 80 code points by default, never inside one", () => {
    const [line] = toPromptLines([para(0, { text: "𠮷😀".repeat(60) })]).split("\n");
    expect(line!.split("|")[6]).toBe("𠮷😀".repeat(40));
    expect(toPromptLines([para(0, { text: "𠮷😀𠮷" })], 2)).toMatch(/\|𠮷😀$/);
  });

  it("keeps a paragraph on one line with its separators escaped", () => {
    const text = "甲|乙\n丙\r\n丁\u2028戊\\n";
    expect(toPromptLines([para(0, { text, styleName: "樣|式" })])).toBe(
      "0|樣\\|式|12|0|0|0|甲\\|乙\\n丙\\n丁\\n戊\\\\n",
    );
  });
});

describe("chunkParagraphs", () => {
  const paragraphs = Array.from({ length: 1000 }, (_, i) => para(i));

  it("splits 1000 paragraphs into 3 batches of at most 400, overlapping by 20", () => {
    const chunks = chunkParagraphs(paragraphs);
    expect(chunks.map((chunk) => [chunk[0]!.index, chunk.at(-1)!.index])).toEqual([
      [0, 399],
      [380, 779],
      [760, 999],
    ]);
  });

  it("adds no batch that only repeats the overlap", () => {
    expect(chunkParagraphs(paragraphs.slice(0, 400))).toHaveLength(1);
    expect(chunkParagraphs(paragraphs.slice(0, 401))).toHaveLength(2);
    expect(chunkParagraphs([])).toEqual([]);
  });

  it("refuses an overlap that would never advance", () => {
    expect(() => chunkParagraphs(paragraphs, 20, 20)).toThrow(RangeError);
  });

  it.each([
    [0, 0],
    [2.5, 0],
    [2, -1],
    [4, 1.5],
  ])("refuses size %s with overlap %s, which would skip or cut paragraphs", (size, overlap) => {
    expect(() => chunkParagraphs(paragraphs, size, overlap)).toThrow(RangeError);
  });
});

describe("parseStructureResponse", () => {
  const valid = new Set([0, 1, 2]);

  it("drops unknown indexes, non-integer indexes and illegal roles", () => {
    const labels = [
      { index: 0, role: "h1", reason: "章名" },
      { index: 999, role: "h1" },
      { index: 1.5, role: "h1" },
      { index: "2", role: "h1" },
      { index: 1, role: "title" },
      null,
      "h1",
    ];
    expect(parseStructureResponse({ labels }, valid)).toEqual([{ index: 0, role: "h1", reason: "章名" }]);
  });

  it("keeps the last label of an index", () => {
    const labels = [
      { index: 0, role: "h1" },
      { index: 0, role: "h2", reason: 3 },
    ];
    expect(parseStructureResponse({ labels }, valid)).toEqual([{ index: 0, role: "h2" }]);
  });

  it("reads a JSON string, fenced or not", () => {
    const json = JSON.stringify({ labels: [{ index: 2, role: "body" }] });
    for (const raw of [json, `\`\`\`json\n${json}\n\`\`\``, ` \`\`\`\n${json}\n\`\`\`\n`]) {
      expect(parseStructureResponse(raw, valid)).toEqual([{ index: 2, role: "body" }]);
    }
  });

  it("returns nothing for a malformed reply", () => {
    for (const raw of [undefined, null, 1, "", "抱歉", '{"labels":', [], {}, { labels: "h1" }, "null"]) {
      expect(parseStructureResponse(raw, valid)).toEqual([]);
    }
  });
});

describe("shared rules", () => {
  it("ships the prompt, explaining the line format", () => {
    expect(STRUCTURE_PROMPT).toContain("index|style|size|bold|center|break|text");
  });

  it("ships three examples whose labels fit their own paragraphs", () => {
    expect(STRUCTURE_EXAMPLES).toHaveLength(3);
    for (const { paragraphs, labels } of STRUCTURE_EXAMPLES) {
      const indexes = new Set(paragraphs.map((p) => p.index));
      expect(indexes.size).toBe(paragraphs.length);
      expect(paragraphs.map((p) => Object.keys(p).sort())).toEqual(paragraphs.map(() => Object.keys(para(0)).sort()));
      for (const { headingLevel } of paragraphs) expect([0, 1, 2, 3]).toContain(headingLevel);
      expect(labels.length).toBeGreaterThan(0);
      expect(parseStructureResponse({ labels }, indexes)).toEqual(labels);
    }
  });

  it("describes the reply with only the keywords Vertex accepts", () => {
    const allowed = new Set(["type", "properties", "required", "items", "enum", "description"]);
    const keywords = (schema: Record<string, unknown>): string[] => [
      ...Object.keys(schema),
      ...Object.values((schema.properties ?? {}) as Record<string, Record<string, unknown>>).flatMap(keywords),
      ...(schema.items ? keywords(schema.items as Record<string, unknown>) : []),
    ];
    expect(keywords(STRUCTURE_RESPONSE_SCHEMA as Record<string, unknown>).filter((k) => !allowed.has(k))).toEqual([]);
  });
});
