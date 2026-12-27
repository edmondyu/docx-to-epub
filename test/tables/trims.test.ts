import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { pdfTrims } from "../../src/tables/trims.js";

const bytes = (...parts: (string | Uint8Array)[]): Uint8Array => new Uint8Array(Buffer.concat(parts.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : part))));

describe("where a PDF is to be cut", () => {
  it("is read by the page's object, whichever corner comes first", async () => {
    const data = bytes(
      "%PDF-1.4\n7 0 obj\n<</Type/Page/MediaBox[0 0 500 700]/TrimBox[10.5 20 390 -5]>>\nendobj\n",
      "8 0 obj\n<</Type/Page/MediaBox[0 0 500 700]>>\nendobj\n9 0 obj <</TrimBox [ 1 2 3 4 ] /Type /Page>> endobj",
    );
    expect(await pdfTrims(data)).toEqual(new Map([[7, [10.5, -5, 390, 20]], [9, [1, 2, 3, 4]]]));
  });

  it("is not taken from the page after, where a page keeps its own elsewhere", async () => {
    const data = bytes("%PDF-1.4\n7 0 obj\n<</Type/Page/TrimBox 10 0 R>>\nendobj\n8 0 obj\n<</Type/Page/TrimBox[1 2 3 4]>>\nendobj\n");
    expect(await pdfTrims(data)).toEqual(new Map([[8, [1, 2, 3, 4]]]));
  });

  it("is not taken from words that only say it", async () => {
    const page = (more: string): string => `3 0 obj <</Type /Page /Note (an old (one) \\) /TrimBox [1 1 2 2]) ${more}>> endobj`;
    expect(await pdfTrims(bytes(page("")))).toEqual(new Map());
    expect(await pdfTrims(bytes("3 0 obj <</Type /Page % /TrimBox [1 1 2 2]\n>> endobj"))).toEqual(new Map());
    expect(await pdfTrims(bytes("3 0 obj <</Type /Page /TrimBox [1 1 2 2]>> endobj\n3 0\nobj <</Type /Page>> endobj"))).toEqual(new Map());
    expect(await pdfTrims(bytes(page("/TrimBox [10 10 90 90]")))).toEqual(new Map([[3, [10, 10, 90, 90]]]));
  });

  it("is told from the colour its line is shown in", async () => {
    const page = "20 0 <</BoxColorInfo<</TrimBox<</C[0 0 1]/W 1>>>>/TrimBox[10 10 410 610]/Type/Page>>";
    const packed = deflateSync(Buffer.from(page));
    expect((await pdfTrims(bytes(`3 0 obj\n<</Type/ObjStm/Filter/FlateDecode/N 1/First 5/Length ${packed.length}>>stream\n`, packed, "\nendstream\nendobj\n"))).get(20)).toEqual([10, 10, 410, 610]);
  });

  it("is not looked for in a stream that unpacks to more than any book has", async () => {
    const page = "20 0 <</TrimBox[10 10 410 610]/Type/Page>>";
    const trims = async (after: number): Promise<number> => {
      const packed = deflateSync(Buffer.concat([Buffer.from(page), Buffer.alloc(after, " ")]));
      return (await pdfTrims(bytes(`3 0 obj\n<</Type/ObjStm/Filter/FlateDecode/N 1/First 5/Length ${packed.length}>>stream\n`, packed, "\nendstream\nendobj\n"))).size;
    };
    expect(await trims(1024 * 1024)).toBe(1);
    expect(await trims(65 * 1024 * 1024)).toBe(0);
  });

  it("is read from a stream that holds the word that closes one, and says it has more than it does", async () => {
    const text = "20 0 <</Note(endstream)/TrimBox[5 6 105 206]>>";
    const stored = deflateSync(Buffer.from(text), { level: 0 });
    const stream = (length: string): Uint8Array => bytes(`3 0 obj\n<</Type/ObjStm/Filter/FlateDecode/N 1000000000/First 5/Length ${length}>>stream\n`, stored, "\nendstream\nendobj\n");
    expect((await pdfTrims(stream(String(stored.length)))).get(20)).toEqual([5, 6, 105, 206]);
    // With its length kept elsewhere.
    expect((await pdfTrims(stream("9 0 R"))).get(20)).toEqual([5, 6, 105, 206]);
  });

  it("is that of the page as it was last saved, packed or not", async () => {
    const packed = (page: string): Uint8Array => {
      const data = deflateSync(Buffer.from(`20 0 ${page}`));
      return bytes(`3 0 obj\n<</Type/ObjStm/Filter/FlateDecode/N 1/First 5/Length ${data.length}>>stream\n`, data, "\nendstream\nendobj\n");
    };
    const plain = (page: string): Uint8Array => bytes(`20 0 obj\n${page}\nendobj\n`);
    const [old, own] = ["<</Type/Page/TrimBox[5 6 105 206]>>", "<</Type/Page/TrimBox[7 8 107 208]>>"];
    for (const file of [[plain(old), packed(own)], [packed(old), plain(own)], [plain(old), plain(own)], [packed(old), packed(own)]]) expect((await pdfTrims(bytes(...file))).get(20)).toEqual([7, 8, 107, 208]);
    for (const later of [packed, plain]) expect((await pdfTrims(bytes(plain(old), later("<</Type/Page/MediaBox[0 0 110 212]>>")))).size).toBe(0);
    // One that is said elsewhere is not known, and the old one is no longer true.
    for (const later of [packed, plain]) expect((await pdfTrims(bytes(plain(old), later("<</Type/Page/TrimBox 9 0 R>>")))).size).toBe(0);
    // What only names the page is not the page.
    expect((await pdfTrims(bytes(plain(old), "21 0 obj\n<</Type/Pages/Kids[20 0 R]>>\nendobj\n"))).get(20)).toEqual([5, 6, 105, 206]);
  });

  it("is read from packed objects, and none from damaged ones", async () => {
    const objects = ["<</Type/Page/TrimBox[5 6 105 206]>>", "<</Type/Page>>", "<</Type/Page/TrimBox[7 8 107 208]>>"];
    const index = objects.map((_, i) => `${20 + i} ${objects.slice(0, i).join(" ").length + (i ? 1 : 0)}`).join(" ") + " ";
    const packed = deflateSync(Buffer.from(index + objects.join(" ")));
    const head = `/First ${index.length}/Length ${packed.length}/N 3/Type/ObjStm>>stream\r\n`;
    const data = bytes("%PDF-1.5\n3 0 obj\n<</Filter/FlateDecode", head, packed, "\r\nendstream\nendobj\n");
    expect(await pdfTrims(data)).toEqual(new Map([[20, [5, 6, 105, 206]], [22, [7, 8, 107, 208]]]));
    const damaged = bytes("3 0 obj\n<</Filter/FlateDecode", head, "not packed at all", "\r\nendstream");
    expect(await pdfTrims(damaged)).toEqual(new Map());
  });

  it("is that of the page itself, not one in its strings, however deep, or in what is within it", async () => {
    const own = "/TrimBox[10 20 110 220]";
    for (const other of ["/Note(/TrimBox[1 2 3 4])", "/Note(a (b (c (d)) /TrimBox [1 2 3 4]) \\) e)", "/PieceInfo<</Own<</X 1>>/TrimBox[1 2 3 4]>>", "/Note<</TrimBox[1 2 3 4]>>"]) {
      for (const [page, trims] of [[`${other}${own}`, [[20, [10, 20, 110, 220]]]], [`${own}${other}`, [[20, [10, 20, 110, 220]]]], [other, []]] as [string, [number, number[]][]][]) {
        const packed = deflateSync(Buffer.from(`20 0 <</Type/Page${page}>>`));
        expect(await pdfTrims(bytes(`20 0 obj\n<</Type/Page${page}>>\nendobj\n`))).toEqual(new Map(trims));
        expect(await pdfTrims(bytes(`3 0 obj\n<</Type/ObjStm/Filter/FlateDecode/N 1/First 5/Length ${packed.length}>>stream\n`, packed, "\nendstream\nendobj\n"))).toEqual(new Map(trims));
      }
    }
  });

  it("is that of a page whose strings and comments have the words that close an object", async () => {
    const own = "/TrimBox[10 20 110 220]";
    for (const other of ["/Note(endobj)", "% endobj\n"]) for (const page of [`${other}${own}`, `${own}${other}`]) for (const kind of [`/Type/Page${page}`, `${page}/Type/Page`]) {
      expect(await pdfTrims(bytes(`20 0 obj\n<<${kind}>>\nendobj\n21 0 obj\n<</TrimBox[1 2 3 4]>>\nendobj\n`))).toEqual(new Map([[20, [10, 20, 110, 220]]]));
    }
  });

  it("is not read from what a damaged stream gives before it breaks, while the end of a line after a stream is no damage", async () => {
    const text = `20 0 <</Type/Page/TrimBox[5 6 105 206]>>${Array.from({ length: 40000 }, (_, i) => (i * 7919) % 1000).join(" ")}`;
    const packed = deflateSync(Buffer.from(text));
    const stream = (own: Uint8Array, end: string) => bytes("3 0 obj\n<</Type/ObjStm/Filter/FlateDecode/N 1/First 5/Length 9 0 R>>stream\n", own, `${end}endstream\nendobj\n`);
    for (const end of ["", "\n", "\r", "\r\n"]) expect((await pdfTrims(stream(packed, end))).get(20)).toEqual([5, 6, 105, 206]);
    for (const broken of [packed.subarray(0, packed.length - 2000), Buffer.concat([packed.subarray(0, packed.length - 4), Buffer.from([1, 2, 3, 4])])]) expect((await pdfTrims(stream(broken, "\n"))).size).toBe(0);
  });
});
