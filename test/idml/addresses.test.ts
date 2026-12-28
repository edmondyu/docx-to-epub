import { describe, expect, it } from "vitest";
import { brokenAddresses } from "../../src/idml/addresses.js";
import { inlinesHtml, type InlineContext } from "../../src/idml/inline.js";
import { chapter, make } from "../helpers/make-book.js";
import { PLAIN } from "../../src/idml/marks.js";
import type { Inline, Marks } from "../../src/idml/types.js";

const MARKS: Marks = { ...PLAIN, font: "s" };
const CONTEXT = { dominantFont: "s", isFangsongUsual: false, isBoldUsual: false, note: () => "" } as InlineContext;
/** A line as its runs, parted by `|`, with a break at each `\n`. */
const runs = (line: string, marks: Partial<Marks> = {}): Inline[] =>
  line.split(/(\n)|\|/).filter(Boolean).map((text) => (text === "\n" ? { kind: "break" } : { kind: "text", text, marks: { ...MARKS, ...marks } }) as Inline);
const html = (line: string, ctx: Partial<InlineContext> = {}): string => inlinesHtml(runs(line), { ...CONTEXT, ...ctx });
const linked = (line: string): string[] => [...html(line).matchAll(/<a href="([^"]*)">(.*?)<\/a>/g)].map((one) => `${one[1]}=${one[2]}`);

describe("the addresses in the text", () => {
  it("have links, with what they show as in print", () => {
    expect(linked("網址：www.example.com/hills 電郵：valley.lamp@example.org")).toEqual(["https://www.example.com/hills=www.example.com/hills", "mailto:valley.lamp@example.org=valley.lamp@example.org"]);
    expect(linked("請到example.com.hk/a_b?c=1&d=2看")).toEqual(["https://example.com.hk/a_b?c=1&amp;d=2=example.com.hk/a_b?c=1&amp;d=2"]);
    expect(linked("HTTP://example.net/A")).toEqual(["HTTP://example.net/A=HTTP://example.net/A"]);
  });
  it("have links in capitals too, but for the name of a tool", () => {
    expect(linked("WWW.EXAMPLE.COM 和 LAMP@EXAMPLE.ORG 和 https://example.com/report.PDF")).toEqual(["https://WWW.EXAMPLE.COM=WWW.EXAMPLE.COM", "mailto:LAMP@EXAMPLE.ORG=LAMP@EXAMPLE.ORG", "https://example.com/report.PDF=https://example.com/report.PDF"]);
    expect(linked("用 ASP.NET 寫")).toEqual([]);
  });
  it("end before the stops and brackets after them, but for a bracket of their own", () => {
    expect(linked("（見 https://example.com/lamp。）").map((one) => one.split("=")[1])).toEqual(["https://example.com/lamp"]);
    expect(linked("see (www.example.com/lamp), or www.example.com/a_(b).").map((one) => one.split("=")[1])).toEqual(["www.example.com/lamp", "www.example.com/a_(b)"]);
  });
  it("are none of the names of people and books, nor of what only looks like one", () => {
    for (const line of ["書籍設計　林溪@ValleyLamp Design", "讀《山谷.com》和《lamp.com》", "見 3.14 和 U.S. 的 lamp.txt", "@valley", "lamp.communism"]) expect(linked(line)).toEqual([]);
    expect(html("www.example.com", { isHeading: true })).toBe("www.example.com");
  });
  it("go on over the runs they are set in, and over a line that they are broken in", () => {
    expect(linked("www.exa|mple.com/a")).toEqual(["https://www.example.com/a=www.example.com/a"]);
    expect(linked("https://example.com/hills/\nlamp-1 頁")).toEqual(["https://example.com/hills/lamp-1=https://example.com/hills/lamp-1"]);
    expect(html("www.example.com\n電郵")).toBe('<a href="https://www.example.com">www.example.com</a><br/>電郵');
    expect(linked("www.example.com\nwww.example.org")).toHaveLength(2);
  });
  it("are whole where what follows on the next line is something else", () => {
    expect(linked("https://www.example.com/\nE-mail：info@example.com")).toEqual(["https://www.example.com/=https://www.example.com/", "mailto:info@example.com=info@example.com"]);
    expect(linked("https://www.example.com/hills/\nISBN 978")).toEqual(["https://www.example.com/hills/=https://www.example.com/hills/"]);
    expect(linked("www.example.com/\ninfo@example.com")).toHaveLength(2);
    expect(linked("https://www.example.com/\nlamp")).toEqual([]);
  });
  it("are known by http whatever is before them, and are no tools for writing programs", () => {
    expect(linked("網頁URLhttps://example.com/a")).toEqual(["https://example.com/a=https://example.com/a"]);
    expect(linked("用 ASP.NET 和 vb.net 寫程式")).toEqual([]);
  });
  it("have none where nothing tells whether the next line is of them", () => {
    expect(linked("https://example.com/hills\nlamp")).toEqual([]);
    expect(brokenAddresses(runs("https://example.com/hills\nlamp"))).toEqual(["https://example.com/hills"]);
    expect(brokenAddresses(runs("https://example.com/hills\n山谷"))).toEqual([]);
  });
  it("keep a link of their own, and have the space before them outside it", () => {
    expect(inlinesHtml(runs("www.example.com", { link: "https://example.com/own" }), CONTEXT)).toBe('<a href="https://example.com/own">www.example.com</a>');
    expect(html("網址www.example.com", { pangu: { dash: "tight", ellipsis: "tight" } })).toBe('網址 <a href="https://www.example.com">www.example.com</a>');
  });
  it("have none of what may be broken in the finished book either, which tells of it", async () => {
    const { print } = chapter("第一章", "山谷的網頁是https://example.com/hills", "lamp，歡迎光臨。", "另見https://example.org/lamp。");
    const { story } = chapter("第一章", "山谷的網頁是https://example.com/hills\u2028lamp，歡迎光臨。", "另見https://example.org/lamp。");
    const { html, report } = await make([{ story, print }]);
    expect([...html.matchAll(/<a href="(http[^"]*)"/g)].map(([, link]) => link)).toEqual(["https://example.org/lamp"]);
    expect(report.find(({ code }) => code === "address-broken")).toMatchObject({ level: "yellow" });
  });
});
