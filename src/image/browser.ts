import type { ImageProcessor } from "../types.js";
import { cropBox } from "./crop.js";
import { JPEG_QUALITY, UnsupportedImageError, createImageProcessor } from "./processor.js";

/** Safari on iOS draws nothing on a canvas of more than 16,777,216 pixels, and an illustration needs far fewer. */
const CANVAS_MAX_PIXELS = 8_000_000;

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
    const scale = Math.min(1, Math.sqrt(CANVAS_MAX_PIXELS / (width * height)));
    try {
      const canvas = new OffscreenCanvas(Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale)));
      const context = canvas.getContext("2d")!;
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, left, top, width, height, 0, 0, canvas.width, canvas.height);
      const blob = await canvas.convertToBlob({ type: "image/png" });
      return new Uint8Array(await blob.arrayBuffer());
    } catch (cause) {
      throw new UnsupportedImageError(cause);
    } finally {
      bitmap.close();
    }
  },
});
