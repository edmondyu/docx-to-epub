import type { ImageCrop } from "../types.js";

/** The crop as it lies once the picture is turned a quarter clockwise. */
const quarterTurn = ({ left, top, right, bottom }: ImageCrop): ImageCrop => ({ left: bottom, top: left, right: top, bottom: right });

/** The crop of a picture as stored, on the picture turned upright by `degrees`. */
export function turnCrop(crop: ImageCrop, degrees: number): ImageCrop {
  let turned = crop;
  for (let turns = degrees / 90; turns > 0; turns--) turned = quarterTurn(turned);
  return turned;
}

/** How far a camera's JPEG is to be turned clockwise to stand upright; null when it is mirrored too. */
export function exifTurn(data: Uint8Array): number | null {
  if (data[0] !== 0xff || data[1] !== 0xd8) return 0;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // Walk the marker segments up to the start of the scan.
  for (let at = 2; at + 4 <= data.length && data[at] === 0xff && data[at + 1] !== 0xda; at += 2 + view.getUint16(at + 2)) {
    // APP1 holds "Exif\0\0", then a TIFF header and its first directory.
    if (data[at + 1] !== 0xe1 || at + 18 > data.length || view.getUint32(at + 4) !== 0x45786966) continue;
    const tiff = at + 10;
    const isLittle = view.getUint16(tiff) === 0x4949;
    const directory = tiff + view.getUint32(tiff + 4, isLittle);
    const entries = directory + 2 <= data.length ? view.getUint16(directory, isLittle) : 0;
    for (let i = 0; i < entries && directory + 14 + i * 12 <= data.length; i++) {
      const entry = directory + 2 + i * 12;
      if (view.getUint16(entry, isLittle) !== 0x0112) continue;
      const orientation = view.getUint16(entry + 8, isLittle);
      if (orientation < 2 || orientation > 8) return 0;
      return { 3: 180, 6: 90, 8: 270 }[orientation] ?? null;
    }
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
