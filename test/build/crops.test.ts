import JSZip from "jszip";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { cropBox, exifTurn, turnCrop } from "../../src/image/crop.js";
import { build, nodeImageProcessor } from "../../src/node.js";
import { makeDocx, type ParaSpec } from "../helpers/make-docx.js";

const PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture";
type Colour = "red" | "lime" | "blue" | "yellow";
/** A picture 40 × 40, of a colour in each quarter: top left, top right, bottom left, bottom right. */
async function quarters(colours: Colour[] = ["red", "lime", "blue", "yellow"], size = 40): Promise<sharp.Sharp> {
  const half = size / 2;
  const base = sharp({ create: { width: size, height: size, channels: 3, background: "white" } });
  const tiles = await Promise.all(colours.map((background) => sharp({ create: { width: half, height: half, channels: 3, background } }).png().toBuffer()));
  return sharp(await base.composite(tiles.map((input, i) => ({ input, left: (i % 2) * half, top: Math.floor(i / 2) * half }))).png().toBuffer());
}
const nameOf = ([r, g, b]: number[]): string => (r! > 200 ? (g! > 200 ? (b! > 200 ? "white" : "yellow") : "red") : g! > 200 ? "lime" : b! > 200 ? "blue" : "other");

const blip = (id: string, crop: string, properties = '<a:prstGeom prst="rect"/>', alt = ""): string =>
  `<w:r><w:drawing><wp:inline><wp:docPr id="1" name="p" descr="${alt}"/><a:graphic><a:graphicData uri="${PIC}"><pic:pic>` +
  `<pic:blipFill><a:blip r:embed="${id}"/>${crop}<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr>${properties}</pic:spPr>` +
  "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>";

/** Builds a book of one chapter whose pictures are drawn from the files given, rId f1 on. */
async function bookOf(files: [string, Uint8Array][], pictures: string[], images?: Awaited<ReturnType<typeof nodeImageProcessor>>) {
  const paragraphs: ParaSpec[] = [{ runs: "第一章", style: "Heading1" }, { runs: "正文。" }, ...pictures.map((raw) => ({ runs: "", raw }))];
  const zip = await JSZip.loadAsync(await makeDocx({ paragraphs }));
  const path = "word/_rels/document.xml.rels";
  const rels = (await zip.file(path)?.async("string")) ?? '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  const own = files.map(([name], i) => `<Relationship Id="f${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/>`);
  zip.file(path, rels.replace("</Relationships>", `${own.join("")}</Relationships>`));
  for (const [name, data] of files) zip.file(`word/media/${name}`, data);
  const result = await build({ docx: await zip.generateAsync({ type: "uint8array" }), meta: { title: "書", author: "某" }, images });
  const epub = await JSZip.loadAsync(result.epub);
  const names = Object.keys(epub.files).filter((name) => name.includes("Images/image_")).sort();
  const outputs = await Promise.all(names.map((name) => epub.file(name)!.async("nodebuffer")));
  const item = (code: string) => result.report.find((one) => one.code === code);
  return { outputs, item, report: result.report };
}
/** The size of a picture, and its colours a few pixels inside each corner. */
async function look(data: Buffer): Promise<string> {
  const { data: pixels, info } = await sharp(data).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number): string => nameOf([...pixels.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)]);
  const [r, b] = [info.width - 4, info.height - 4];
  return `${info.width}×${info.height} ${[at(3, 3), at(r, 3), at(3, b), at(r, b)].join(" ")}`;
}

describe("cropped pictures", () => {
  it("outputs only what Word shows, from a PNG and a JPEG", async () => {
    const png = new Uint8Array(await (await quarters()).png().toBuffer());
    const jpeg = new Uint8Array(await (await quarters()).jpeg({ quality: 100, chromaSubsampling: "4:4:4" }).toBuffer());
    const { outputs, item } = await bookOf([["a.png", png], ["b.jpg", jpeg]], [blip("f1", '<a:srcRect r="50000"/>'), blip("f2", '<a:srcRect t="50%"/>')]);
    expect(await Promise.all(outputs.map(look))).toEqual(["20×40 red red blue blue", "40×20 blue yellow blue yellow"]);
    expect(item("image-not-cropped")).toBeUndefined();
    expect(item("image-crop-unsure")).toBeUndefined();
  });

  it("keeps one file apart for each crop, and leaves an uncropped one as it was", async () => {
    const png = new Uint8Array(await (await quarters()).png().toBuffer());
    const { outputs } = await bookOf([["a.png", png]], [
      blip("f1", ""), blip("f1", '<a:srcRect l="50000"/>'), blip("f1", '<a:srcRect l="50000"/>'), blip("f1", '<a:srcRect l="-5000" t="0"/>'),
    ]);
    expect(outputs).toHaveLength(2);
    expect(new Uint8Array(outputs[0]!)).toEqual(png);
    expect(await look(outputs[1]!)).toBe("20×40 lime lime yellow yellow");
  });

  it("reads VML crops, in 65536ths or as a decimal", async () => {
    const png = new Uint8Array(await (await quarters()).png().toBuffer());
    const vml = (crop: string): string => `<w:r><w:pict><v:shape><v:imagedata r:id="f1" ${crop}/></v:shape></w:pict></w:r>`;
    const { outputs } = await bookOf([["a.png", png]], [vml('cropleft="32768f"'), vml('cropbottom=".5"')]);
    expect(await Promise.all(outputs.map(look))).toEqual(["20×40 lime lime yellow yellow", "40×20 red lime red lime"]);
  });

  it("crops a photograph its camera turned, as Word turned it too, and else asks", async () => {
    // Stored on its side: turned a quarter clockwise it reads red, lime, blue, yellow.
    const stored = await quarters(["lime", "yellow", "red", "blue"]);
    const photo = new Uint8Array(await stored.jpeg({ quality: 100, chromaSubsampling: "4:4:4" }).withMetadata({ orientation: 6 }).toBuffer());
    const turned = '<a:xfrm rot="5400000"/><a:prstGeom prst="rect"/>';
    const sure = await bookOf([["a.jpg", photo]], [blip("f1", '<a:srcRect l="50000"/>', turned)]);
    // Its stored left half is what stands on top.
    expect(await Promise.all(sure.outputs.map(look))).toEqual(["40×20 blue yellow blue yellow"]);
    expect(sure.item("image-crop-unsure")).toBeUndefined();
    const unsure = await bookOf([["a.jpg", photo]], [blip("f1", '<a:srcRect l="50000"/>')]);
    expect(await Promise.all(unsure.outputs.map(look))).toEqual(["20×40 lime lime yellow yellow"]);
    expect(unsure.item("image-crop-unsure")).toMatchObject({ level: "yellow", detail: "〈第一章〉第 1 幅圖" });
  });

  it("lists the pictures it cannot crop, and outputs them whole", async () => {
    const png = new Uint8Array(await (await quarters()).png().toBuffer());
    const gif = new Uint8Array(await (await quarters()).gif().toBuffer());
    const pictures = [blip("f1", ""), blip("f2", '<a:srcRect l="50000"/>', undefined, "渡口的燈"), blip("f1", "", '<a:prstGeom prst="ellipse"/>'), blip("f1", '<a:srcRect l="60000" r="40000"/>')];
    const { outputs, item } = await bookOf([["a.png", png], ["b.gif", gif]], pictures);
    expect(outputs).toHaveLength(4);
    expect(item("image-not-cropped")).toMatchObject({
      level: "yellow", message: expect.stringContaining("有 3 幅") as string, detail: "〈第一章〉第 2 幅圖：渡口的燈\n〈第一章〉第 3 幅圖\n〈第一章〉第 4 幅圖",
    });
    const { crop: _crop, ...older } = await nodeImageProcessor();
    const own = await bookOf([["a.png", png]], [blip("f1", '<a:srcRect l="50000"/>')], older);
    expect(own.item("image-not-cropped")?.detail).toBe("〈第一章〉第 1 幅圖");
  });

  it("outputs an SVG whole, and asks about a turned picture that is no JPEG", async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100"/></svg>');
    const vector = await bookOf([["a.svg", svg]], [blip("f1", '<a:srcRect l="50000"/>')]);
    expect(new Uint8Array(vector.outputs[0]!)).toEqual(svg);
    expect(vector.item("image-not-cropped")?.detail).toBe("〈第一章〉第 1 幅圖");
    for (const format of ["png", "webp", "tiff"] as const) {
      const turned = new Uint8Array(await (await quarters()).withMetadata({ orientation: 6 }).toFormat(format).toBuffer());
      expect(exifTurn(turned), format).toBeNull();
      expect(exifTurn(new Uint8Array(await (await quarters()).toFormat(format).toBuffer())), format).toBe(0);
      for (let end = 0; end < turned.length; end += 1) expect(() => exifTurn(turned.slice(0, end))).not.toThrow();
      const { item } = await bookOf([[`a.${format}`, turned]], [blip("f1", '<a:srcRect l="50000"/>')]);
      expect(item("image-crop-unsure"), format).toBeDefined();
    }
  });

  it("reports a file that cannot be read once", async () => {
    const { report } = await bookOf([["a.wmf", new Uint8Array([1, 2, 3])]], [blip("f1", '<a:srcRect l="50000"/>')]);
    expect(report.filter(({ code }) => code.startsWith("image-")).map(({ code }) => code)).toEqual(["image-unsupported"]);
  });
});

describe("the parts of a crop", () => {
  it("never lets in a pixel of what was cut", () => {
    expect(cropBox({ width: 101, height: 30 }, { left: 0.25, top: 0.1, right: 0.25, bottom: 0 })).toEqual({ left: 26, top: 3, width: 49, height: 27 });
    expect(cropBox({ width: 10, height: 10 }, { left: 0.5, top: 0, right: 0.5, bottom: 0 })).toBeNull();
  });

  it("turns with the picture", () => {
    const crop = { left: 1, top: 2, right: 3, bottom: 4 };
    expect(turnCrop(crop, 90)).toEqual({ left: 4, top: 1, right: 2, bottom: 3 });
    expect(turnCrop(crop, 180)).toEqual({ left: 3, top: 4, right: 1, bottom: 2 });
    expect(turnCrop(crop, 360)).toEqual(crop);
  });

  it("reads a camera's orientation, and none from a damaged file", async () => {
    const jpeg = async (orientation?: number): Promise<Uint8Array> => {
      const plain = sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } }).jpeg();
      return new Uint8Array(await (orientation ? plain.withMetadata({ orientation }) : plain).toBuffer());
    };
    expect(await Promise.all([undefined, 1, 3, 6, 8, 5].map(async (n) => exifTurn(await jpeg(n))))).toEqual([0, 0, 180, 90, 270, null]);
    const whole = await jpeg(6);
    for (let end = 0; end < whole.length; end += 1) expect(() => exifTurn(whole.slice(0, end))).not.toThrow();
  });
});
