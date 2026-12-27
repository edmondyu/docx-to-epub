import { describe, expect, it } from "vitest";
import { LINES, make, type Print } from "../helpers/make-book.js";
import { para, run } from "../helpers/make-idml.js";

/** A number that is only smaller than the words around, on their line. */
const small = (n: number | string): string => `</CharacterStyleRange><CharacterStyleRange PointSize="5"><Content>${n}</Content>${run("", "")}`;
const marked = (at: number, n: number | string): string => `<Content>${LINES[at]!.slice(0, 6)}</Content>${small(n)}<Content>${LINES[at]!.slice(6)}</Content>`;
const plainLine = (at: number, n: number | string): string => `${LINES[at]!.slice(0, 6)}${n}${LINES[at]!.slice(6)}`;
const upright = (xml: string): string => xml.replace("<ParagraphStyleRange", '<StoryPreference StoryOrientation="Vertical"/><ParagraphStyleRange');
const NOTES = ["橋在村口。", "鐘在塔上。"];

interface Options {
  isVertical?: boolean;
  /** What each line of the notes is set as. */
  notes?: string[];
  size?: number;
  marks?: [number | string, number | string];
  /** What stands over the notes. */
  title?: string;
  /** A second chapter, with marks and notes of its own. */
  next?: { marks: [number, number]; notes: string[] };
}

/** Chapters with a mark on each of two lines and the notes at their end. */
async function chapters({ isVertical = false, notes = NOTES.map((text, i) => `${i + 1} ${text}`), size = 7, marks = [1, 2], title, next }: Options = {}) {
  const at = (i: number): [number, number] => (isVertical ? [340 - 30 * i, 80] : [40, 80 + 30 * i]);
  const page = (name: string, [one, two]: [number | string, number | string], own: string[], from: number) => {
    const lines = [name, plainLine(from, one), plainLine(from + 1, two), ...(title ? [title] : []), ...own];
    return {
      story: para(name, { style: "title", size: 20 }) + para(marked(from, one)) + para(marked(from + 1, two)) + (title ? para(title, { size }) : "") + own.map((text) => para(text, { size })).join(""),
      print: lines.map((line, i): Print[number] => [...at(i), line]),
    };
  };
  const pages = [page("第一章　山谷", marks, notes, 0), next ? page("第二章　鐘聲", next.marks, next.notes, 2) : { story: para("第二章　鐘聲", { style: "title", size: 20 }) + para(LINES[2]), print: [[...at(0), "第二章　鐘聲"], [...at(1), LINES[2]]] as Print }];
  if (isVertical) pages[0]!.story = upright(pages[0]!.story);
  const { html, report } = await make(pages, { isThread: true });
  return { html, codes: report.map(({ code }) => code), report, links: html.match(/epub:type="noteref"/g)?.length ?? 0 };
}

describe.each([["across", false], ["upright", true]])("notes at the end of a chapter with small numbers for marks, in lines %s", (_, isVertical) => {
  it("are linked both ways without a title over them", async () => {
    const { html, codes, links } = await chapters({ isVertical });
    expect(links).toBe(2);
    expect(html).toMatch(/id="note_1">.*橋在村口。/);
    expect(html).toMatch(/id="note_2">.*鐘在塔上。/);
    expect(html).toMatch(/href="#back_note_2"/);
    expect(codes).toContain("typed-notes-linked");
    expect(codes).not.toContain("conservation-failed");
    expect(codes).not.toContain("note-mismatch");
  });

  it("are so with nothing between the number and the words, in the size of the text, or in signs", async () => {
    expect((await chapters({ isVertical, notes: NOTES.map((text, i) => `${i + 1}${text}`) })).links).toBe(2);
    expect((await chapters({ isVertical, size: 10 })).links).toBe(2);
    expect((await chapters({ isVertical, marks: ["〔1〕", "〔2〕"], notes: NOTES.map((text, i) => `〔${i + 1}〕${text}`) })).links).toBe(2);
  });

  it("are so under a title", async () => {
    expect((await chapters({ isVertical, title: "註釋", notes: NOTES.map((text, i) => `${i + 1}${text}`) })).links).toBe(2);
  });
});

describe("notes at the end of a chapter", () => {
  it("may begin again or count on in the next", async () => {
    const own = ["船在湖邊。", "燈在門前。"];
    expect((await chapters({ next: { marks: [1, 2], notes: own.map((text, i) => `${i + 1} ${text}`) } })).links).toBe(4);
    expect((await chapters({ next: { marks: [3, 4], notes: own.map((text, i) => `${i + 3} ${text}`) } })).links).toBe(4);
  });

  it("are a list of the text where no mark is of them", async () => {
    const { html, links } = await chapters({ marks: [7, 9] });
    expect(links).toBe(0);
    expect(html).toContain("橋在村口。");
  });

  it("are told of by their marks, which stay small, where they are not found", async () => {
    const { html, links, report } = await chapters({ notes: ["村口有一道木橋。"] });
    expect(links).toBe(0);
    expect(report.find(({ code }) => code === "note-marks-unlinked")).toMatchObject({ level: "yellow", pages: [1] });
    expect(html).toMatch(/<sup[^>]*>\s*1<\/sup>/);
    // Those of verses, whose first opens the paragraph, are none.
    const verses = para(`${small(1)}<Content>${LINES[0]}</Content>${small(2)}<Content>${LINES[1]}</Content>${small(3)}<Content>${LINES[2]}</Content>`);
    const scripture = await make([{ story: verses, print: [[40, 80, `1${LINES[0]}2${LINES[1]}3${LINES[2]}`]] }, { story: para(LINES[3]), print: [[40, 80, LINES[3]]] }], { isThread: true });
    expect(scripture.report.map(({ code }) => code)).not.toContain("note-marks-unlinked");
    const within = para(`<Content>${LINES[0]!.slice(0, 6)}</Content>${small(1)}<Content>${LINES[1]}</Content>${small(2)}<Content>${LINES[2]}</Content>${small(3)}<Content>${LINES[4]}</Content>`);
    const quoted = await make([{ story: within, print: [[40, 80, `${LINES[0]!.slice(0, 6)}1${LINES[1]}2${LINES[2]}3${LINES[4]}`]] }, { story: para(LINES[3]), print: [[40, 80, LINES[3]]] }], { isThread: true });
    expect(quoted.report.map(({ code }) => code)).not.toContain("note-marks-unlinked");
    expect(quoted.html).not.toContain("<sup");
    // Another small number beside them is none of theirs.
    const beside = para(marked(0, 1)) + para(`${marked(1, 2)}${small(35)}<Content>頁</Content>`);
    const both = await make([{ story: beside, print: [[40, 80, plainLine(0, 1)], [40, 120, `${plainLine(1, 2)}35頁`]] }, { story: para(LINES[3]), print: [[40, 80, LINES[3]]] }], { isThread: true });
    expect(both.report.map(({ code }) => code)).toContain("note-marks-unlinked");
    expect(both.html).toMatch(/<sup[^>]*>\s*1<\/sup>/);
    expect(both.html).not.toMatch(/<sup[^>]*>\s*35/);
    // A small number alone is told of by nothing.
    expect((await chapters({ marks: [12, 80], notes: ["村口有一道木橋。"] })).codes).not.toContain("note-marks-unlinked");
  });
});
