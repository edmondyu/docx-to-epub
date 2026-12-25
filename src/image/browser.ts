import type { ImageProcessor } from "../types.js";
import { cropBox } from "./crop.js";
import { JPEG_QUALITY, UnsupportedImageError, createImageProcessor } from "./processor.js";

/** Decoded upright, and converted from any embedded profile when drawn. */
async function decode(data: Uint8Array): Promise<ImageBitmap> {
  // Node has neither, and the image is not at fault there.
  if (typeof createImageBitmap === "undefined" || typeof OffscreenCanvas === "undefined") {
    throw new Error("browserImageProcessor needs a browser; use the node entry");
  }
  try {
    return await createImageBitmap(new Blob([data.slice()]), { imageOrientation: "from-image" });
  } catch (cause) {
    throw new UnsupportedImageError(cause);
  }
}

export const browserImageProcessor: ImageProcessor = createImageProcessor({
  async size(data) {
    const bitmap = await decode(data);
    const { width, height } = bitmap;
    bitmap.close();
    return { width, height };
  },

  async toJpeg(data, box) {
    const bitmap = await decode(data);
    const scale = box ? Math.min(1, box.maxWidth / bitmap.width, box.maxHeight / bitmap.height) : 1;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: JPEG_QUALITY / 100 });
    return new Uint8Array(await blob.arrayBuffer());
  },

  async crop(data, crop) {
    const bitmap = await decode(data);
    const box = cropBox(bitmap, crop);
    if (!box) {
      bitmap.close();
      throw new UnsupportedImageError();
    }
    const { left, top, width, height } = box;
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d")!.drawImage(bitmap, left, top, width, height, 0, 0, width, height);
    bitmap.close();
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return new Uint8Array(await blob.arrayBuffer());
  },
});
