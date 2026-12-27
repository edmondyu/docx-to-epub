import { describe, expect, it } from "vitest";
import { codeNames, codeText, isCode } from "../../src/idml/codes.js";
import { lettersOf } from "../../src/idml/print.js";
import type { Raster } from "../../src/tables/pdf.js";
import type { ImageRef } from "../../src/types.js";

const SQUARES = 25;
/** A drawing of dark squares, each so many pixels wide. */
function drawn(isDark: (x: number, y: number) => boolean, unit = 4, across = SQUARES): Raster {
  const size = across * unit;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let i = 0; i < size * size; i += 1) if (isDark(Math.floor((i % size) / unit), Math.floor(i / size / unit))) data.set([0, 0, 0], i * 4);
  return { data, width: size, height: size };
}
const inCorner = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < 7 && y < 7 && (x % 6 === 0 || y % 6 === 0 || (x > 1 && x < 5 && y > 1 && y < 5));
const isNear = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < 8 && y < 8;
/** A code with some of its corners, and squares of no order between them. */
const code = (corners: [number, number][]) => (x: number, y: number): boolean =>
  corners.some(([left, top]) => isNear(x - left, y - top)) ? corners.some(([left, top]) => inCorner(x - left, y - top)) : (x * 7 + y * 13 + x * y) % 5 < 2;
const ALL: [number, number][] = [[0, 0], [SQUARES - 7, 0], [0, SQUARES - 7]];

describe("a QR code", () => {
  it("is told by the squares in three of its corners, however large it is drawn", () => {
    for (const unit of [2, 4, 9]) expect(isCode(drawn(code(ALL), unit))).toBe(true);
  });

  it("is no other drawing", () => {
    expect(isCode(drawn(code(ALL.slice(0, 2))))).toBe(false);
    expect(isCode(drawn((x, y) => (x + y) % 2 === 0))).toBe(false);
    expect(isCode(drawn(() => false))).toBe(false);
    expect(isCode({ data: new Uint8ClampedArray(), width: 0, height: 0 })).toBe(false);
  });

  it("is no picture that has one in its corner", () => {
    const poster = drawn((x, y) => x < SQUARES && y < SQUARES && code(ALL)(x, y), 4, 60);
    expect(isCode(poster)).toBe(false);
  });

  it("is read, though nothing of the paper around it is in the picture", async () => {
    const rows = "18qkf mvk1 wrx9 wrbx wtb1 mts1 18prz 2dc 16lr1 48q9 mx4c wdqw 161n4 4uq 18nai mw0f wpqj wrsq wtn4 mz54 18rse".split(" ").map((row) => parseInt(row, 36));
    const real = drawn((x, y) => ((rows[y]! >> (20 - x)) & 1) === 1, 4, 21);
    expect(isCode(real)).toBe(true);
    expect(await codeText(real)).toBe("HTTPS://A.HK/1");
    expect(await codeText(drawn(code(ALL)))).toBeNull();
  });

  const box = { x0: 100, y0: 100, x1: 160, y1: 160 };
  const named = (lines: [string, number][], codes = 1, language = "zh-TW"): string[] => {
    const letters = lines.map(([text]) => lettersOf(text)).join("");
    const y = lines.flatMap(([text, at]) => [...lettersOf(text)].map(() => at));
    const book = {
      paragraphs: lines.map(([text]) => ({ page: 0, inlines: [{ kind: "text", text }] })),
      print: [{ letters, x: y.map(() => 100), y, number: 1, view: [], left: 0, top: 0 }],
      match: { offset: 0 },
    } as unknown as Parameters<typeof codeNames>[0];
    const placed = Array.from({ length: codes }, (_, i) => ({ page: 0, box, image: { href: `${i}.jpg`, isCode: true } as ImageRef }));
    return [...codeNames(book, placed, language).values()];
  };

  it("is called by the one address beside it, if any", () => {
    expect(named([["網址：https://example.com/a。", 170], ["請掃描", 90]])).toEqual(["二維碼，連結至 https://example.com/a"]);
    expect(named([["https://example.com/a", 170], ["https://example.com/b", 180]])).toEqual(["二維碼"]);
    expect(named([["https://example.com/a", 500]])).toEqual(["二維碼"]);
    expect(named([["See www.example.com.", 170]], 1, "en")).toEqual(["QR code, to www.example.com"]);
  });

  it("has no address where there are two codes, or where it goes on over a line", () => {
    expect(named([["https://example.com/a", 170]], 2)).toEqual(["二維碼", "二維碼"]);
    expect(named([["https://example.com/books/\nletters", 170]])).toEqual(["二維碼"]);
    expect(named([["https://example.com/books\n請掃描", 170]])).toEqual(["二維碼，連結至 https://example.com/books"]);
  });
});
