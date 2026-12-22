import { afterEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import sharp from "sharp";
import { EpubCheck } from "@likecoin/epubcheck-ts";
import { writeEpub } from "../../src/epub/zip.js";
import * as browserEntry from "../../src/index.js";
import * as nodeEntry from "../../src/node.js";
import { chapter, image, unzip } from "../helpers/book.js";

const input = {
  meta: { title: "測試書", author: "某人", isbn: "978-0-00-000000-2" },
  chapters: [chapter("第一章")],
  images: [],
  houseAppendix: "\n/* extra (build_epub) */\n",
};

afterEach(() => {
  vi.useRealTimers();
});

describe("writeEpub", () => {
  it("stores the mimetype first and deflates the rest, without folder entries", async () => {
    const epub = await writeEpub(input);
    const view = new DataView(epub.buffer, epub.byteOffset);
    const ascii = (from: number, length: number): string =>
      new TextDecoder().decode(epub.subarray(from, from + length));
    // The first local file header: method at 8, name at 30.
    expect(view.getUint16(8, true)).toBe(0);
    expect(view.getUint16(28, true)).toBe(0);
    expect(ascii(30, 8)).toBe("mimetype");
    expect(ascii(38, 20)).toBe("application/epub+zip");

    const zip = await JSZip.loadAsync(epub);
    const names = Object.keys(zip.files);
    expect(names[0]).toBe("mimetype");
    expect(Object.values(zip.files).filter((file) => file.dir)).toEqual([]);
    let at = 0;
    const methods: number[] = [];
    while (view.getUint32(at, true) === 0x04034b50) {
      methods.push(view.getUint16(at + 8, true));
      at += 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true) + view.getUint32(at + 18, true);
    }
    expect(methods).toHaveLength(names.length);
    expect(new Set(methods.slice(1))).toEqual(new Set([8]));
  });

  it("packages the style sheets, the appendix on 3ook-extra only", async () => {
    const read = await unzip(await writeEpub(input));
    expect(await read("OEBPS/Styles/3ook-extra.css")).toMatch(/\/\* extra \(build_epub\) \*\/\n$/);
    for (const name of ["book-style", "style-reset", "style-standard", "style-advance", "font"]) {
      expect(await read(`OEBPS/Styles/${name}.css`)).not.toContain("(build_epub)");
    }
    expect(await read("OEBPS/Styles/style-nav.css")).toContain("list-style-type: none");
    expect(await read("META-INF/container.xml")).toContain('full-path="OEBPS/content.opf"');
  });

  it("is deterministic for the same input at the same time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-23T00:00:00Z"));
    const first = await writeEpub(input);
    expect(await writeEpub(input)).toEqual(first);
  });

  it("passes epubcheck", async () => {
    const pixel = sharp({ create: { width: 12, height: 16, channels: 3, background: "#fff" } });
    const jpeg = new Uint8Array(await pixel.clone().jpeg().toBuffer());
    const png = new Uint8Array(await pixel.clone().png().toBuffer());
    const epub = await writeEpub({
      ...input,
      chapters: [
        chapter("書名", { nav: false, isFrontMatter: true }),
        chapter("第一章", {
          html: '<h1>第一章</h1>\n<h2 id="nav1">小節</h2>\n<p><img class="fit" src="../Images/image_001.png" alt="插圖"/></p>',
          subnav: [{ id: "nav1", title: "小節", level: 2 }],
        }),
      ],
      images: [image(png)],
      cover: { data: jpeg, mediaType: "image/jpeg", width: 12, height: 16 },
    });
    const result = await EpubCheck.validate(epub);
    expect(result.messages.filter((m) => m.severity === "error" || m.severity === "fatal")).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it("is exported from both entries", () => {
    for (const entry of [browserEntry, nodeEntry]) {
      expect(entry.writeEpub).toBe(writeEpub);
      expect(entry.urnFor).toBeTypeOf("function");
    }
  });
});
