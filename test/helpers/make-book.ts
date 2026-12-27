import JSZip from "jszip";
import { buildIdmlWith, type IdmlBuildResult } from "../../src/idml/build.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import type { ReportItem } from "../../src/types.js";
import { fakePdf, makeIdml, para, type BookSpec, type ItemSpec } from "./make-idml.js";

export const LINES = ["晨霧籠罩山谷，牧人趕着羊群走過木橋。", "村口的老榕樹下，孩子圍坐聽故事。", "黃昏時分，遠處傳來悠長的鐘聲。", "夜裡下起細雨，屋簷滴滴答答作響。"] as const;
export const FRAME: ItemSpec["box"] = [40, 60, 360, 540];
export const TITLE = `<ParagraphStyle Self="ParagraphStyle/title" Name="title" PointSize="20"/>`;

export type Print = [number, number, string][];
type Meta = Parameters<typeof buildIdmlWith>[0]["meta"];

/** A book with a story to a page, or one that goes through all its pages. */
export async function make(pages: { story: string; print: Print }[], { items = [], stories = {}, images = {}, rules, meta = {}, styles = TITLE, structure, isThread = false, fonts }: { isThread?: boolean; fonts?: string; rules?: Record<number, number[][]>; items?: ItemSpec[]; stories?: Record<string, string>; images?: Parameters<typeof fakePdf>[1] extends infer T ? NonNullable<T> extends { images?: infer I } ? I : never : never; meta?: Partial<Meta>; styles?: string; structure?: Parameters<typeof buildIdmlWith>[0]["structure"] } = {}): Promise<{ files: Map<string, string>; html: string; css: string; report: ReportItem[]; order: string[]; read: IdmlBook; contents: IdmlBuildResult["contents"] }> {
  const spec: BookSpec = {
    pages: pages.length, styles, fonts, stories: { ...(isThread ? { s: pages.map(({ story }) => story).join("") } : Object.fromEntries(pages.map(({ story }, i) => [`s${i}`, story]))), ...stories },
    items: [...pages.map((_, page) => ({ page, box: FRAME, ...(isThread ? { story: "s", id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < pages.length - 1 ? `f${page + 1}` : "n" } : { story: `s${page}` }) })), ...items],
  };
  const pdf = fakePdf(pages.map(({ print }) => print), { images, rules });
  const book = await readIdml({ idml: await makeIdml(spec), pdf });
  const { epub, report, contents } = await buildIdmlWith({ book, pdf, meta: { title: "測試書", author: "作者", ...meta } as Meta, structure }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(epub);
  const files = new Map(await Promise.all(Object.keys(zip.files).filter((path) => /\.(?:xhtml|css|opf)$/.test(path)).map(async (path): Promise<[string, string]> => [path.replace(/^.*\//, ""), await zip.file(path)!.async("string")])));
  const html = [...files].filter(([name]) => name.startsWith("chapter_")).sort(([a], [b]) => a.localeCompare(b)).map(([, text]) => /<body[^>]*>([^]*)<\/body>/.exec(text)![1]!).join("").replace(/\s*\n\s*/g, "");
  const opf = files.get("content.opf")!;
  const hrefs = new Map([...opf.matchAll(/<item id="([^"]+)" href="(?:Text\/)?([^"]+)"/g)].map(([, id, href]) => [id!, href!]));
  return { read: book, contents, files, html, css: [...files].filter(([name]) => name.endsWith(".css")).map(([, text]) => text).join("\n"), report, order: [...opf.matchAll(/idref="([^"]+)"/g)].map(([, id]) => hrefs.get(id!)!) };
}
export const plain = (line: string, i = 0): [number, number, string] => [40, 110 + i * 30, line];
export const chapter = (title: string, ...lines: string[]): { story: string; print: Print } => ({ story: para(title, { style: "title", size: 20 }) + lines.map((line) => para(line)).join(""), print: [[40, 80, title], ...lines.map(plain)] });
