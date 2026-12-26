import { describe, expect, it } from "vitest";
import { byLook } from "../../src/idml/repeats.js";
import type { PdfSource, Raster } from "../../src/tables/pdf.js";

/** Pages of white, each with a colour in its band. */
function source(colours: number[], drawn: number[] = []): PdfSource {
  return {
    render: async (number: number): Promise<Raster> => {
      drawn.push(number);
      const data = new Uint8ClampedArray(100 * 100 * 4).fill(255);
      for (let at = 0; at < 100 * 20; at += 1) data.fill(colours[number - 1]!, at * 4, at * 4 + 3);
      return { data, width: 100, height: 100 };
    },
  } as unknown as PdfSource;
}
const marks = (count: number, height: number) => Array.from({ length: count }, (_, i) => ({ number: i + 1, box: { x0: 0, y0: 0, x1: 100, y1: height } }));

describe("places alike in size", () => {
  it.each([4, 8, 20])("are told by what is drawn there, though only %i high", async (height) => {
    const [parts] = await byLook(source([20, 20, 200, 20]))([marks(4, height)]);
    expect(parts!.map((own) => own.map(({ number }) => number))).toEqual([[1, 2, 4], [3]]);
  });
  it("have each page drawn once for all lists", async () => {
    const drawn: number[] = [];
    await byLook(source([20, 20, 20], drawn))([marks(3, 8), marks(3, 20)]);
    expect(drawn).toEqual([1, 2, 3]);
  });
});
