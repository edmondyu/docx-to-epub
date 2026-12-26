import type { ImageBox, ImageCrop, ImageProcessor } from "../types.js";

/** The display box of an illustration: a portrait screen limits a landscape picture by its width. */
export const IMAGE_BOX: ImageBox = { maxWidth: 1200, maxHeight: 1600 };
/** What has words in it is given more, whichever way it lies, as they must stay legible. */
export const WORDS_BOX: ImageBox = { maxWidth: 1600, maxHeight: 1600 };
/** A cover is shown on store listings, so its long edge is capped whichever way it lies. */
export const COVER_BOX: ImageBox = { maxWidth: 1600, maxHeight: 1600 };
export const JPEG_QUALITY = 85;

/** Thrown for input that cannot be decoded as an image. */
export class UnsupportedImageError extends Error {
  constructor(cause?: unknown) {
    super("Unsupported or damaged image", { cause });
    this.name = "UnsupportedImageError";
  }
}

/** What a platform has to provide, both of which throw `UnsupportedImageError`. */
export interface ImageCodec {
  size: ImageProcessor["size"];
  /**
   * An upright sRGB JPEG, transparency flattened onto white,
   * scaled down to fit the box when there is one.
   */
  toJpeg(data: Uint8Array, box?: ImageBox): Promise<Uint8Array>;
  /** An upright PNG of the pixels in `cropBox`, which leaves none when it is null. */
  crop(data: Uint8Array, crop: ImageCrop): Promise<Uint8Array>;
}

const startsWith = (data: Uint8Array, bytes: number[], at = 0): boolean =>
  bytes.every((byte, i) => data[at + i] === byte);

const ascii = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0));

/** The media type of an EPUB raster image, from its bytes. */
function sniff(data: Uint8Array): string | null {
  if (startsWith(data, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(data, [0x89, ...ascii("PNG")])) return "image/png";
  if (startsWith(data, ascii("GIF8"))) return "image/gif";
  if (startsWith(data, ascii("RIFF")) && startsWith(data, ascii("WEBP"), 8)) return "image/webp";
  return null;
}

/** Whether the bytes are text such as SVG. */
const isMarkup = (data: Uint8Array): boolean => /^\s*</.test(new TextDecoder().decode(data.subarray(0, 100)));

/** Whether an ICC profile's description names it sRGB. */
function isSrgbProfile(icc: Uint8Array): boolean {
  const view = new DataView(icc.buffer, icc.byteOffset, icc.byteLength);
  const tags = icc.length >= 132 ? view.getUint32(128) : 0;
  for (let at = 132; at < 132 + tags * 12 && at + 12 <= icc.length; at += 12) {
    if (!startsWith(icc, ascii("desc"), at)) continue;
    const start = view.getUint32(at + 4);
    // ASCII in version 2 profiles, UTF-16 in version 4, which dropping the NULs reads alike.
    const text = String.fromCharCode(...icc.subarray(start, start + view.getUint32(at + 8)));
    return text.replaceAll("\0", "").includes("sRGB");
  }
  return false;
}

/** Whether the bytes are a grey or three-channel JPEG with no profile other than sRGB. */
function isSrgbJpeg(data: Uint8Array): boolean {
  if (sniff(data) !== "image/jpeg") return false;
  const icc: number[] = [];
  let components = 0;
  // Walk the marker segments up to the start of the scan.
  for (let at = 2; at + 4 <= data.length && data[at] === 0xff && data[at + 1] !== 0xda; ) {
    const marker = data[at + 1]!;
    const end = at + 2 + data[at + 2]! * 256 + data[at + 3]!;
    // APP2 holds the profile, after a 14-byte header.
    if (marker === 0xe2 && startsWith(data, ascii("ICC_PROFILE\0"), at + 4)) {
      for (const byte of data.subarray(at + 18, end)) icc.push(byte);
    }
    // SOF0 to SOF15, less the DHT, JPG and DAC markers in that range.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) components = data[at + 9]!;
    at = end;
  }
  return (components === 1 || components === 3) && (!icc.length || isSrgbProfile(new Uint8Array(icc)));
}

export function createImageProcessor(codec: ImageCodec): ImageProcessor {
  return {
    size: codec.size,

    async crop(data, crop): Promise<Uint8Array> {
      // One frame would stand for the whole animation, and pixels for vector art.
      if (sniff(data) === "image/gif" || isMarkup(data)) throw new UnsupportedImageError();
      return codec.crop(data, crop);
    },

    async fit(data, mediaType, box): Promise<{ data: Uint8Array; mediaType: string }> {
      const type = sniff(data);
      // Animations and vector art are passed through.
      if (type === "image/gif") return { data, mediaType: type };
      if (mediaType === "image/svg+xml" && isMarkup(data)) {
        return { data, mediaType };
      }
      const jpeg = await codec.toJpeg(data, box);
      // An EPUB image already inside the box is kept as it is when recompressing would not make it smaller.
      if (type && jpeg.length >= data.length) {
        const { width, height } = await codec.size(data);
        if (width <= box.maxWidth && height <= box.maxHeight) return { data, mediaType: type };
      }
      return { data: jpeg, mediaType: "image/jpeg" };
    },

    async toSrgbJpeg(data): Promise<{ data: Uint8Array; changed: boolean }> {
      if (!isSrgbJpeg(data)) return { data: await codec.toJpeg(data), changed: true };
      await codec.size(data);
      return { data, changed: false };
    },
  };
}
