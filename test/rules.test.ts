import { describe, expect, it } from "vitest";
import {
  STRUCTURE_EXAMPLES,
  STRUCTURE_PROMPT,
  STRUCTURE_RESPONSE_SCHEMA,
  chunkParagraphs,
  chapterNumber,
  dropSentenceHeadings,
  isEndMark,
  parseStructureResponse,
  toPromptLines,
  toStructureContents,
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

describe("toStructureContents", () => {
  it("is the prompt lines alone when nothing is styled", () => {
    expect(toStructureContents([para(0)])).toBe(toPromptLines([para(0)]));
  });

  it("lists the styled headings of the whole manuscript first", () => {
    const headings = [{ index: 3, level: 1, text: "第一章|渡口" }];
    expect(toStructureContents([para(9)], headings)).toBe(
      "全書已有的標題：\n3|1|第一章\\|渡口\n\n要判斷的段落：\n9|Normal|12|0|0|0|段落 9",
    );
  });
});

describe("dropSentenceHeadings", () => {
  const kept = (paragraphs: ParaInfo[]): number[] =>
    dropSentenceHeadings(paragraphs.map(({ index }) => ({ index, role: "h1" })), paragraphs).map((l) => l.index);
  const body = para(0, { text: "雨下了整夜，屋簷的水一直滴到天亮才停。" });

  it("drops plain sentences, exclamations and dialogue", () => {
    const texts = ["她真的走了。", "砰！", "「誰？」", "沒有人回答⋯⋯"];
    expect(kept([body, ...texts.map((text, i) => para(i + 1, { text }))])).toEqual([]);
  });

  it.each(["第廿一章 誰在敲門？", "第卅回 走吧！", "第两节 誰？", "第三话 走吧！"])("keeps every wording of a chapter number: %s", (text) => {
    expect(kept([body, para(1, { text })])).toEqual([1]);
  });

  it("keeps what is set apart, worded as a chapter, or no sentence", () => {
    expect(
      kept([
        body,
        para(1, { text: "救命！", bold: true }),
        para(2, { text: "救命！", centered: true }),
        para(3, { text: "救命！", fontSizePt: 16 }),
        para(4, { text: "救命！", pageBreakBefore: true }),
        para(5, { text: "", pageBreakBefore: true }),
        para(6, { text: "救命！" }),
        para(7, { text: "救命！", headingLevel: 1 }),
        para(8, { text: "第十二章 誰在敲門？" }),
        para(9, { text: "後記" }),
      ]),
    ).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("leaves body labels alone", () => {
    expect(dropSentenceHeadings([{ index: 0, role: "body" }], [body])).toHaveLength(1);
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

  it("carries every example in the prompt, one of them a styled novel with short lines", () => {
    for (const { headings, paragraphs, labels } of STRUCTURE_EXAMPLES) {
      expect(STRUCTURE_PROMPT).toContain(toStructureContents(paragraphs, headings));
      expect(STRUCTURE_PROMPT).toContain(JSON.stringify({ labels }));
      expect(dropSentenceHeadings(labels, paragraphs)).toEqual(labels);
    }
    expect(STRUCTURE_EXAMPLES.some(({ headings }) => headings?.length)).toBe(true);
  });

  it("ships examples whose labels fit their own paragraphs", () => {
    expect(STRUCTURE_EXAMPLES).toHaveLength(4);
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

describe("isEndMark", () => {
  it.each(["卷一完", "全書 完", "《夜航》 第二部 完", "卷一　完", "部二完", "（卷三十終）", "後記完", "番外完", "番外二　完", "***第二部完***", "第二部　完", "（完）", "——終——", "全書完", "【全文完】", "《夜航》第一部完", "《夜航》完", "上卷終", "待續", "（未完待續）", "第十章完", "第3季 完結", "The End", "- FIN -", "To be continued⋯⋯", "全剧终"])(
    "tells %s", (text) => {
      expect(isEndMark(text)).toBe(true);
      expect(chapterNumber(text)).toBeNull();
    },
  );

  it.each(["卷一", "卷一　完璧歸趙", "番外", "後記", "番外完成之後", "", "***", "完", "終", "終章", "完結篇", "第十章 終", "第二十回　完", "第二部", "第二部　完璧歸趙", "待續的故事", "完美的一天", "The Endless Sea", "Finland", "故事還未完", "他說：「完。」"])(
    "leaves %s", (text) => expect(isEndMark(text)).toBe(false),
  );

  it("still numbers a last chapter by that title", () => {
    expect(chapterNumber("第十章 終")).toEqual({ unit: "章", n: 10 });
  });
});
