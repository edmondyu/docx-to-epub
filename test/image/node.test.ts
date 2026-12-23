import { existsSync } from "node:fs";
import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { nodeImageProcessor } from "../../src/image/node.js";
import { COVER_BOX, IMAGE_BOX, UnsupportedImageError } from "../../src/image/processor.js";
import type { ImageProcessor } from "../../src/types.js";

const ADOBE_RGB = "/System/Library/ColorSync/Profiles/AdobeRGB1998.icc";
// Elsewhere than macOS, sharp's own wide-gamut profile stands in for Adobe RGB.
const PROFILE = existsSync(ADOBE_RGB) ? ADOBE_RGB : "p3";

const canvas = (width: number, height: number, channels: 3 | 4 = 3): sharp.Sharp =>
  sharp({ create: { width, height, channels, background: { r: 30, g: 200, b: 60, alpha: channels === 4 ? 0 : 1 } } });

const noise = (width: number, height: number): sharp.Sharp =>
  sharp({
    create: {
      width,
      height,
      channels: 3,
      background: "#000000",
      noise: { type: "gaussian", mean: 128, sigma: 30 },
    },
  });

let processor: ImageProcessor;
beforeAll(async () => {
  processor = await nodeImageProcessor();
});

describe("size", () => {
  it("measures as the picture is displayed", async () => {
    const data = await canvas(40, 20).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    expect(await processor.size(data)).toEqual({ width: 20, height: 40 });
  });

  it("throws on what it cannot decode", async () => {
    await expect(processor.size(new Uint8Array([1, 2, 3]))).rejects.toThrow(UnsupportedImageError);
  });
});

describe("fit", () => {
  it("scales a 3000x2000 PNG into the box as a JPEG", async () => {
    const data = await noise(3000, 2000).png().toBuffer();
    const out = await processor.fit(data, "image/png", IMAGE_BOX);
    expect(out.mediaType).toBe("image/jpeg");
    expect(await processor.size(out.data)).toEqual({ width: 1200, height: 800 });
    expect(await processor.size((await processor.fit(data, "image/png", COVER_BOX)).data)).toEqual({
      width: 1600,
      height: 1067,
    });
  });

  it("flattens transparency onto white", async () => {
    const data = await noise(200, 200).ensureAlpha(0).png().toBuffer();
    const out = await processor.fit(data, "image/png", IMAGE_BOX);
    const pixels = await sharp(out.data).raw().toBuffer();
    expect([...pixels.subarray(0, 3)]).toEqual([255, 255, 255]);
  });

  it("keeps an original that would not get smaller, under its true media type", async () => {
    const data = await canvas(10, 10).png().toBuffer();
    const out = await processor.fit(data, "image/jpeg", IMAGE_BOX);
    expect(out).toEqual({ data, mediaType: "image/png" });
  });

  it("scales an oversized original down even when its file is smaller than the JPEG", async () => {
    const data = await canvas(3000, 2000).png({ palette: true, colours: 2 }).toBuffer();
    const out = await processor.fit(data, "image/png", COVER_BOX);
    expect(await processor.size(out.data)).toEqual({ width: 1600, height: 1067 });
  });

  it("never keeps a format that is not an EPUB image", async () => {
    const data = await canvas(10, 10).tiff({ compression: "deflate" }).toBuffer();
    expect((await processor.fit(data, "image/jpeg", IMAGE_BOX)).mediaType).toBe("image/jpeg");
  });

  it("passes GIF and SVG through", async () => {
    const gif = await canvas(2000, 2000).gif().toBuffer();
    expect(await processor.fit(gif, "image/gif", IMAGE_BOX)).toEqual({ data: gif, mediaType: "image/gif" });
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="9999" height="1"/>');
    expect(await processor.fit(svg, "image/svg+xml", IMAGE_BOX)).toEqual({ data: svg, mediaType: "image/svg+xml" });
  });

  it("throws a typed error on an unknown format", async () => {
    const data = new TextEncoder().encode("not an image");
    await expect(processor.fit(data, "image/jpeg", IMAGE_BOX)).rejects.toThrow(UnsupportedImageError);
  });
});

describe("toSrgbJpeg", () => {
  it("converts a JPEG with an Adobe RGB profile", async () => {
    const data = await canvas(40, 20).jpeg().withIccProfile(PROFILE).toBuffer();
    expect((await sharp(data).metadata()).icc).toBeDefined();
    const out = await processor.toSrgbJpeg(data);
    expect(out.changed).toBe(true);
    const meta = await sharp(out.data).metadata();
    expect([meta.format, meta.space, meta.icc]).toEqual(["jpeg", "srgb", undefined]);
  });

  it("converts a CMYK JPEG", async () => {
    const data = await canvas(40, 20).toColourspace("cmyk").jpeg().toBuffer();
    const out = await processor.toSrgbJpeg(data);
    expect(out.changed).toBe(true);
    expect((await sharp(out.data).metadata()).channels).toBe(3);
  });

  it("converts another format", async () => {
    const out = await processor.toSrgbJpeg(await canvas(10, 10, 4).png().toBuffer());
    expect(out.changed).toBe(true);
    expect((await sharp(out.data).metadata()).format).toBe("jpeg");
  });

  it.each([
    ["without a profile", () => canvas(10, 10).jpeg()],
    ["tagged sRGB", () => canvas(10, 10).jpeg().withIccProfile("srgb")],
    ["in grey", () => canvas(10, 10).toColourspace("b-w").jpeg()],
  ])("leaves a JPEG %s alone", async (_name, make) => {
    const data = await make().toBuffer();
    expect(await processor.toSrgbJpeg(data)).toEqual({ data, changed: false });
  });

  it("throws on what it cannot decode", async () => {
    await expect(processor.toSrgbJpeg(new Uint8Array([1, 2, 3]))).rejects.toThrow(UnsupportedImageError);
  });
});

describe("without sharp", () => {
  afterEach(() => {
    vi.doUnmock("sharp");
    vi.resetModules();
  });

  it("says what to install", async () => {
    vi.doMock("sharp", () => {
      throw new Error("Cannot find package");
    });
    vi.resetModules();
    const fresh = await import("../../src/image/node.js");
    await expect(fresh.nodeImageProcessor()).rejects.toThrow(/npm install sharp/);
  });
});
