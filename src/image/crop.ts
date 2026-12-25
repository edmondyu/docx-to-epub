import type { ImageCrop } from "../types.js";

/** The crop as it lies once the picture is turned a quarter clockwise. */
const quarterTurn = ({ left, top, right, bottom }: ImageCrop): ImageCrop => ({ left: bottom, top: left, right: top, bottom: right });

/** The crop of a picture as stored, on the picture turned upright by `degrees`. */
export function turnCrop(crop: ImageCrop, degrees: number): ImageCrop {
  let turned = crop;
  for (let turns = degrees / 90; turns > 0; turns--) turned = quarterTurn(turned);
  return turned;
}

/** Where the TIFF block with a picture's camera data starts, null when it has none. */
function exifAt(data: Uint8Array, view: DataView): number | null {
  const isAt = (text: string, at: number): boolean => Array.from(text).every((char, i) => data[at + i] === char.charCodeAt(0));
  if (isAt("II*\0", 0) || isAt("MM\0*", 0)) return 0;
  if (isAt("\x89PNG", 0)) {
    for (let at = 8; at + 8 <= data.length; at += 12 + view.getUint32(at)) if (isAt("eXIf", at + 4)) return at + 8;
  } else if (isAt("RIFF", 0) && isAt("WEBP", 8)) {
    for (let at = 12; at + 8 <= data.length; ) {
      // Some writers put the header of a JPEG's block before it.
      if (isAt("EXIF", at)) return isAt("Exif\0\0", at + 8) ? at + 14 : at + 8;
      const size = view.getUint32(at + 4, true);
      at += 8 + size + (size % 2);
    }
  } else if (data[0] === 0xff && data[1] === 0xd8) {
    // Walk the marker segments up to the start of the scan.
    for (let at = 2; at + 4 <= data.length && data[at] === 0xff && data[at + 1] !== 0xda; at += 2 + view.getUint16(at + 2)) {
      if (data[at + 1] === 0xe1 && isAt("Exif\0\0", at + 4)) return at + 10;
    }
  }
  return null;
}

/** How far a picture is to be turned clockwise to stand upright, as its camera noted; null when that is unsure. */
export function exifTurn(data: Uint8Array): number | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tiff = exifAt(data, view);
  if (tiff === null || tiff + 8 > data.length) return 0;
  const isLittle = view.getUint16(tiff) === 0x4949;
  const directory = tiff + view.getUint32(tiff + 4, isLittle);
  const entries = directory + 2 <= data.length ? view.getUint16(directory, isLittle) : 0;
  for (let i = 0; i < entries && directory + 14 + i * 12 <= data.length; i++) {
    const entry = directory + 2 + i * 12;
    if (view.getUint16(entry, isLittle) !== 0x0112) continue;
    const orientation = view.getUint16(entry + 8, isLittle);
    if (orientation < 2 || orientation > 8) return 0;
    // Mirrored, or in a format that not every program turns.
    return data[0] === 0xff ? ({ 3: 180, 6: 90, 8: 270 }[orientation] ?? null) : null;
  }
  return 0;
}

/** What is left of a picture of the given size, in whole pixels, none of them from what was cut; null when nothing is. */
export function cropBox(
  { width, height }: { width: number; height: number },
  { left, top, right, bottom }: ImageCrop,
): { left: number; top: number; width: number; height: number } | null {
  // Rounded a little first, as 0.1 of 30 pixels is not quite 3.
  const inward = (value: number): number => Math.ceil(Number(value.toFixed(6)));
  const x = inward(width * left);
  const y = inward(height * top);
  const box = { left: x, top: y, width: width - x - inward(width * right), height: height - y - inward(height * bottom) };
  return box.width > 0 && box.height > 0 ? box : null;
}
