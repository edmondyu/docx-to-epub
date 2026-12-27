import { describe, expect, it } from "vitest";
import { LINES, make, type Print } from "../helpers/make-book.js";
import { para, run, type ItemSpec } from "../helpers/make-idml.js";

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

  it("take their title with them, over the first of each chapter, and it is no heading", async () => {
    const { html, codes } = await chapters({ isVertical, title: "註釋", next: { marks: [1, 2], notes: ["1 船在湖邊。", "2 燈在門前。"] } });
    expect(html.match(/<div class="endnote"><p class="note-title">註釋<\/p><div class="footnote"/g)).toHaveLength(2);
    expect(html.match(/註釋/g)).toHaveLength(2);
    for (const code of ["conservation-failed", "pdf-only-text"]) expect(codes).not.toContain(code);
    expect((await chapters({ isVertical })).html).not.toContain("note-title");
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

describe("notes in small frames of their own with nothing between the number and the words", () => {
  const NAMED = `<ParagraphStyle Self="ParagraphStyle/title" Name="title" PointSize="20"/><ParagraphStyle Self="ParagraphStyle/note" Name="note" PointSize="7"/><ParagraphStyle Self="ParagraphStyle/source" Name="source" PointSize="7"/>`;
  const note = (text: string): string => para(text, { style: "note", size: 7 });
  /** A page to each chapter, with its marks, and the frames of notes on each page. */
  async function framed(marks: number[][], frames: Record<number, string[][]>, styleOf = (_: string[]): string => "note") {
    const pages = marks.map((own, i) => {
      const name = `第${"一二三四五六七八"[i]}章　山谷`;
      const lines = own.length ? own : [null];
      return {
        story: para(name, { style: "title", size: 20 }) + lines.map((n, j) => para(n === null ? LINES[(i + j) % 4]! : marked((i + j) % 4, n))).join(""),
        print: [[40, 80, name], ...lines.map((n, j): Print[number] => [40, 110 + 30 * j, n === null ? LINES[(i + j) % 4]! : plainLine((i + j) % 4, n)]), ...(frames[i] ?? []).flat().map((text, j): Print[number] => [40, 400 + 14 * j, text])] as Print,
      };
    });
    const stories: Record<string, string> = {};
    const items: ItemSpec[] = [];
    for (const [page, own] of Object.entries(frames)) {
      let y = 392;
      own.forEach((texts, i) => {
        stories[`n${page}_${i}`] = texts.map((text) => note(text).replaceAll("ParagraphStyle/note", `ParagraphStyle/${styleOf(texts)}`)).join("");
        items.push({ page: Number(page), story: `n${page}_${i}`, box: [38, y, 360, y + 14 * texts.length] });
        y += 14 * texts.length;
      });
    }
    const { html, report } = await make(pages, { isThread: true, stories, items, styles: NAMED });
    return { html, report, links: html.match(/epub:type="noteref"/g)?.length ?? 0 };
  }

  it("are known by the look they share, though a chapter has but one", async () => {
    const { links, report } = await framed([[1], [1], [1, 2]], { 0: [["1橋在村口的東邊。"]], 1: [["1鐘在高高的塔上。"]], 2: [["1船在湖邊停泊。", "2燈在門前亮着。"]] });
    expect(links).toBe(4);
    expect(report.map(({ code }) => code)).not.toContain("conservation-failed");
  });

  it("may open with what looks like a day, or be some pages after the mark", async () => {
    const { links, html } = await framed([[1, 2], [1, 2], [1], [], [], [], []], { 0: [["1橋在村口的東邊。", "2鐘在高高的塔上。"]], 1: [["1日本的船在湖邊。", "2燈在門前亮着。"]], 6: [["1山在遠遠的北方。"]] });
    expect(links).toBe(5);
    expect(html).toMatch(/<aside|epub:type="footnote"|id="note_/);
  });

  it("are told of where no mark is found", async () => {
    const { links, report } = await framed([[1], [1], [1, 2], []], { 0: [["1橋在村口的東邊。"]], 1: [["1鐘在高高的塔上。"]], 2: [["1船在湖邊停泊。", "2燈在門前亮着。"]], 3: [["1山在遠遠的北方。"]] });
    expect(links).toBe(4);
    expect(report.some(({ level, pages }) => level === "yellow" && pages?.includes(4))).toBe(true);
  });

  it("come before a list of sources beside them, which keeps its numbers", async () => {
    const { links, html } = await framed([[1, 2], [1, 2]], { 0: [["① 山谷舊事一卷", "② 木橋新編二卷"], ["1橋在村口的東邊。", "2鐘在高高的塔上。"]], 1: [["1船在湖邊停泊。", "2燈在門前亮着。"]] }, ([first]) => (first!.startsWith("①") ? "source" : "note"));
    expect(links).toBe(4);
    expect(html).toContain("① 山谷舊事一卷");
    expect(html).toMatch(/id="note_1"[^>]*>(?:(?!<\/p>).)*橋在村口/);
  });
});
