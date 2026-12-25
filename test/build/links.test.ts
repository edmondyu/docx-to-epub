import JSZip from "jszip";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { buildChapters } from "../../src/build/chapters.js";
import { openDocx } from "../../src/docx/package.js";
import { autolink } from "../../src/text/autolink.js";
import { makeDocx, type DocSpec } from "../helpers/make-docx.js";

const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const run = (text: string, rPr = ""): string => `<w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
const link = (id: string, content: string, attrs = ""): string => `<w:hyperlink r:id="${id}"${attrs}>${content}</w:hyperlink>`;
const char = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
const field = (instruction: string, result: string): string =>
  `${char("begin")}<w:r><w:instrText xml:space="preserve">${instruction}</w:instrText></w:r>${char("separate")}${result}${char("end")}`;

/** The chapters of a document whose body and footnotes link to the given targets. */
async function built(spec: DocSpec, targets: Record<string, string>, noteTargets: Record<string, string> = {}) {
  const zip = await JSZip.loadAsync(await makeDocx(spec));
  for (const [part, own] of [["document", targets], ["footnotes", noteTargets]] as const) {
    const path = `word/_rels/${part}.xml.rels`;
    const before =
      (await zip.file(path)?.async("string")) ?? '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    const added = Object.entries(own).map(
      ([id, target]) => `<Relationship Id="${id}" Type="${OFFICE}/hyperlink" Target="${target}" TargetMode="External"/>`,
    );
    zip.file(path, before.replace("</Relationships>", `${added.join("")}</Relationships>`));
  }
  const { chapters, review } = buildChapters(await openDocx(await zip.generateAsync({ type: "uint8array" })), {
    bookTitle: "測試書", splitLevel: 1, navLevel: 1,
  });
  const detail = (code: string) => review.find((item) => item.code === code)?.detail;
  return { html: chapters.map((chapter) => chapter.html).join("\n"), dropped: detail("link-dropped"), differs: detail("link-target-differs") };
}
const paragraph = async (raw: string, targets: Record<string, string> = {}) => {
  const result = await built({ paragraphs: [{ runs: "第一章", style: "Heading1" }, { runs: "見", raw }] }, targets);
  return { ...result, html: result.html.replace("<h1>第一章</h1>\n", "") };
};

describe("links", () => {
  it("keeps a link on words, without Word's own colour and underline", async () => {
    const blue = '<w:color w:val="0563C1"/><w:u w:val="single"/>';
    const { html, dropped, differs } = await paragraph(link("a", run("這個", blue) + run("網站", `${blue}<w:b/>`)) + run("。"), {
      a: "https://example.com/?a=1&amp;b=2",
    });
    expect(html).toBe('<p>見<a href="https://example.com/?a=1&amp;b=2">這個<span class="bold">網站</span></a>。</p>');
    expect([dropped, differs]).toEqual([undefined, undefined]);
  });

  it("looks a note's link up among the notes' own relationships", async () => {
    const { html } = await built(
      {
        paragraphs: [
          { runs: "第一章", style: "Heading1" },
          { runs: "見", raw: link("a", run("甲")), footnotes: [{ afterRun: 0, text: { raw: `<w:p>${link("a", run("乙"))}</w:p>` } }] },
        ],
      },
      { a: "https://example.com/body" },
      { a: "https://example.com/note" },
    );
    expect(html).toContain('<a href="https://example.com/body">甲</a>');
    expect(html).toContain('<a href="https://example.com/note">乙</a>');
  });

  it("keeps mail links and the part of a page a link names", async () => {
    const { html } = await paragraph(link("a", run("來信")) + link("b", run("第二節"), ' w:anchor="two"'), {
      a: "mailto:a@example.com", b: "https://example.com/page",
    });
    expect(html).toBe('<p>見<a href="mailto:a@example.com">來信</a><a href="https://example.com/page#two">第二節</a></p>');
  });

  it("reports links to anything else, and keeps only their words", async () => {
    const { html, dropped } = await paragraph(link("a", run("檔案")) + link("b", run("程式")) + link("none", run("斷了")), {
      a: "file:///C:/a.docx", b: "javascript:alert(1)",
    });
    expect(html).toBe("<p>見檔案程式斷了</p>");
    expect(dropped).toBe("正文：檔案 → file:///C:/a.docx\n正文：程式 → javascript:alert(1)\n正文：斷了 → 沒有網址");
  });

  it("keeps the words of a link within the document that leads nowhere", async () => {
    const { html, dropped } = await paragraph(
      `<w:hyperlink w:anchor="_Toc1">${run("第一節")}</w:hyperlink>` + field(' HYPERLINK \\l "_Toc2" ', run("第二節")),
    );
    expect(html).toBe("<p>見第一節第二節</p>");
    expect(dropped).toBeUndefined();
  });

  it("reads the links Word writes as fields, and ends one left open with its paragraph", async () => {
    const { html } = await paragraph(
      field(' HYPERLINK "https://example.com/a" \\l "b" \\o "提示" ', run("甲")) +
        `<w:fldSimple w:instr=' HYPERLINK "https://example.com/c" '>${run("乙")}</w:fldSimple>` +
        field(" PAGE ", run("丙")),
    );
    expect(html).toBe('<p>見<a href="https://example.com/a#b">甲</a><a href="https://example.com/c">乙</a>丙</p>');
    const open = field('HYPERLINK "https://example.com/"', run("甲")).replace(char("end"), "");
    const { html: next } = await built({ paragraphs: [{ runs: "第一章", style: "Heading1" }, { runs: "", raw: open }, { runs: "乙" }] }, {});
    expect(next).toContain("<p>乙</p>");
  });

  it("follows Word where the words are another address, and asks", async () => {
    const targets = { a: "https://example.com/new", b: "https://example.com/", c: "https://www.example.com/x", d: "mailto:a@example.com" };
    const { html, differs } = await paragraph(
      link("a", run("https://example.com/old")) + run("、") + link("b", run("https://example.com")) + run("、") +
        link("c", run("www.example.com/x")) + run("、") + link("d", run("a@example.com")),
      targets,
    );
    expect(html).toContain('<a href="https://example.com/new">https://example.com/old</a>');
    expect(autolink(html).count).toBe(0);
    expect(differs).toBe("正文：https://example.com/old → https://example.com/new");
  });

  it("tells apart addresses that differ in more than form", async () => {
    const pairs = [
      ["https://example.com/Guide", "https://example.com/guide"],
      ["https://example.com/a%2Fb", "https://example.com/a/b"],
      ["https://example.com/a%252Fb", "https://example.com/a%2Fb"],
      ["https://example.com/search?q=done!", "https://example.com/search?q=done!"],
      ["HTTPS://Example.com/x/", "https://example.com/x"],
      ["https://example.com/書", "https://example.com/%E6%9B%B8"],
      ["A@example.com", "mailto:a@example.com?subject=hi"],
    ];
    const { differs } = await paragraph(
      pairs.map(([shown], i) => link(`r${i}`, run(shown!)) + run("、")).join(""),
      Object.fromEntries(pairs.map(([, target], i) => [`r${i}`, target!])),
    );
    expect(differs?.split("\n").map((line) => line.split(" → ")[0])).toEqual([
      "正文：https://example.com/Guide", "正文：https://example.com/a%2Fb", "正文：https://example.com/a%252Fb",
    ]);
  });

  it("checks each of the links side by side with one target, or one address split over them", async () => {
    const targets = { a: "https://example.com/new" };
    const side = await paragraph(link("a", run("https://example.com/old")) + link("a", run(" read more")), targets);
    expect(side.differs).toBe("正文：https://example.com/old → https://example.com/new");
    const more = link("a", run("https://example.com/new")) + link("a", run("詳情"));
    expect((await paragraph(more, targets)).differs).toBeUndefined();
    expect((await paragraph(link("a", run("https://exam")) + link("a", run("ple.com/new")), targets)).differs).toBeUndefined();
  });

  it("links the words between a field's marks when all share a run", async () => {
    const mark = (type: string) => `<w:fldChar w:fldCharType="${type}"/>`;
    const words = (text: string) => `<w:t>${text}</w:t>`;
    const { html } = await paragraph(
      `<w:r>${mark("begin")}<w:instrText>HYPERLINK "https://example.com/"</w:instrText>${mark("separate")}${words("甲")}${mark("end")}${words("乙")}</w:r>`,
    );
    expect(html).toBe('<p>見<a href="https://example.com/">甲</a>乙</p>');
  });

  it("skips the argument of a field's format switch", async () => {
    const { html, dropped } = await paragraph(
      field('HYPERLINK \\l "_Toc2" \\* MERGEFORMAT', run("甲")) + field('HYPERLINK \\* MERGEFORMAT "https://example.com/"', run("乙")),
    );
    expect(html).toBe('<p>見甲<a href="https://example.com/">乙</a></p>');
    expect(dropped).toBeUndefined();
  });

  it("leaves links out of headings and says so, unless the words are the address", async () => {
    const { html, dropped } = await built(
      {
        paragraphs: [
          { runs: "第一章", style: "Heading1", raw: link("a", run("附 @連結")) },
          { runs: "", style: "Heading2", raw: link("a", run("https://example.com/a")) },
        ],
      },
      { a: "https://example.com/a" },
    );
    expect(html).toBe("<h1>第一章附 @連結</h1>\n<h2>https://example.com/a</h2>");
    expect(dropped).toBe("標題：附 @連結 → https://example.com/a");
  });

  it("makes no empty link, and none inside or around a note reference", async () => {
    const reference = '<w:r><w:footnoteReference w:id="1"/></w:r>';
    const { html } = await built(
      {
        paragraphs: [
          { runs: "第一章", style: "Heading1" },
          { runs: "見", raw: link("a", "") + link("a", run(" ")) + link("a", run("甲") + reference + run("乙")), footnotes: [{ afterRun: 0, text: "註。" }] },
        ],
      },
      { a: "https://example.com/" },
    );
    expect(html).not.toMatch(/<a href="https:[^>]*>\s*<\/a>/);
    expect(html).toMatch(/甲<\/a><sup>.*?<\/sup><a href="https:\/\/example\.com\/">乙<\/a>/);
  });

  it("keeps a picture whose link goes, and says so", async () => {
    const png = new Uint8Array(await sharp({ create: { width: 9, height: 9, channels: 3, background: "#36c" } }).png().toBuffer());
    const drawing = '<w:r><w:drawing><a:blip r:embed="rIdImage1"/></w:drawing></w:r>';
    const { html, dropped } = await built(
      { paragraphs: [{ runs: "第一章", style: "Heading1" }, { runs: "", raw: link("a", drawing) + link("a", run("另一")) }, { runs: "文" }, { runs: "", image: { png } }] },
      { a: "https://example.com/" },
    );
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(dropped).toBe("正文：圖片 → https://example.com/");
  });
});
