import type Sharp from "sharp";
import type { ImageProcessor } from "../types.js";
import { cropBox } from "./crop.js";
import { JPEG_QUALITY, UnsupportedImageError, createImageProcessor } from "./processor.js";

/** sharp is an optional peer dependency, so it is loaded only when asked for. */
async function loadSharp(): Promise<typeof Sharp> {
  try {
    return (await import("sharp")).default;
  } catch (cause) {
    throw new Error("Image processing in Node needs sharp, run: npm install sharp", { cause });
  }
}

async function decoding<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (cause) {
    throw new UnsupportedImageError(cause);
  }
}

export async function nodeImageProcessor(): Promise<ImageProcessor> {
  const sharp = await loadSharp();
  // Warnings, common in camera JPEGs, are let through.
  const open = (data: Uint8Array): ReturnType<typeof Sharp> => sharp(data, { failOn: "error" });

  const size: ImageProcessor["size"] = (data) =>
    decoding(async () => {
      const { width, height, orientation = 1 } = await open(data).metadata();
      // Orientations 5 to 8 lie on their side.
      return orientation >= 5 ? { width: height!, height: width! } : { width: width!, height: height! };
    });

  return createImageProcessor({
    size,

    toJpeg: (data, box) =>
      decoding(async () => {
        const image = open(data).rotate().flatten({ background: "#ffffff" });
        if (box) {
          image.resize({ width: box.maxWidth, height: box.maxHeight, fit: "inside", withoutEnlargement: true });
        }
        const jpeg = image.toColourspace("srgb").jpeg({ quality: JPEG_QUALITY, progressive: true });
        return new Uint8Array(await jpeg.toBuffer());
      }),

    crop: (data, crop) =>
      decoding(async () => {
        const box = cropBox(await size(data), crop);
        if (!box) throw new Error("Nothing is left of the picture");
        return new Uint8Array(await open(data).rotate().extract(box).toColourspace("srgb").png().toBuffer());
      }),
  });
}
