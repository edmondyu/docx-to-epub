import type { Raster } from "./pdf.js";

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(Array.from(type, (c) => c.charCodeAt(0)), 4);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < data.length + 8; i += 1) crc = CRC[(crc ^ out[i]!) & 0xff]! ^ (crc >>> 8);
  view.setUint32(data.length + 8, (crc ^ 0xffffffff) >>> 0);
  return out;
}

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

/** An opaque PNG, in greys when the picture has no colour. Lossless, as a table is lines and small text. */
export async function encodePng({ data, width, height }: Raster): Promise<Uint8Array> {
  let isGrey = true;
  for (let i = 0; i < width * height * 4 && isGrey; i += 4) isGrey = data[i] === data[i + 1] && data[i] === data[i + 2];
  const channels = isGrey ? 1 : 3;
  const stride = width * channels + 1;
  const rows = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    // Each row is stored less the one above, as most rows of a table repeat it.
    rows[y * stride] = 2;
    for (let x = 0; x < width; x += 1) {
      for (let c = 0; c < channels; c += 1) {
        const at = (y * width + x) * 4 + c;
        rows[y * stride + 1 + x * channels + c] = data[at]! - (y ? data[at - width * 4]! : 0);
      }
    }
  }
  const zipped = new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate"));
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, isGrey ? 0 : 2, 0, 0, 0], 8);
  return concat([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk("IHDR", header),
    chunk("IDAT", new Uint8Array(await new Response(zipped).arrayBuffer())),
    chunk("IEND", new Uint8Array()),
  ]);
}
