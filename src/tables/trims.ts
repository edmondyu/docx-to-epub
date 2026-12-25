// pdf.js tells how large a page is, not where it is cut, so the PDF's own objects are looked through for that.

const latin1 = (data: Uint8Array): string => {
  let out = "";
  for (let i = 0; i < data.length; i += 0x8000) out += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return out;
};

/** Where a word stands in the bytes, one place after the other. */
function* placesOf(data: Uint8Array, word: string): Generator<number> {
  const codes = Array.from(word, (one) => one.charCodeAt(0));
  for (let at = data.indexOf(codes[0]!); at >= 0; at = data.indexOf(codes[0]!, at + 1)) {
    if (codes.every((code, i) => data[at + i] === code)) yield at;
  }
}

/** Where a stream ends: by its length where that is given and right, as its bytes may hold the word that closes it. */
function endOf(data: Uint8Array, from: number, dictionary: string): number | undefined {
  const [, own] = /\/Length\s+(\d+)(?!\s+\d+\s+R)(?!\d)/.exec(dictionary) ?? [];
  if (own && /^\s*endstream/.test(latin1(data.subarray(from + Number(own), from + Number(own) + 12)))) return from + Number(own);
  let first: number | undefined;
  for (const end of placesOf(data.subarray(from), "endstream")) {
    // Where the length is kept elsewhere, the word that closes the object right after tells the one that is meant.
    if (/^endstream\s*endobj/.test(latin1(data.subarray(from + end, from + end + 24)))) return from + end;
    first ??= from + end;
  }
  return first;
}

/** Objects take no more than this, so a stream that unpacks to more is not read, as it could take all the memory there is. */
const UNPACKED_MAX = 64 * 1024 * 1024;

/** As much as can be unpacked, as what follows a stream may not be of it. */
async function inflated(data: Uint8Array): Promise<Uint8Array> {
  const reader = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      size += next.value.length;
      if (size > UNPACKED_MAX) {
        await reader.cancel();
        return new Uint8Array(0);
      }
      chunks.push(next.value);
    }
  } catch {
    // Damaged or locked; its pages count as having no trim.
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

const NUMBER = "\\s*([-+]?[\\d.]+)";
const TRIM = new RegExp(`^/TrimBox\\s*\\[${NUMBER}${NUMBER}${NUMBER}${NUMBER}\\s*\\]`);
/** The dictionary of a page is no longer than this on either side of its trim box. */
const REACH = 65536;

/** What is written, with a space for each letter of its strings and comments, which may say anything; a string that is still open has all of the rest. */
const withoutStrings = (text: string): string => text.replace(/%[^\r\n]*|\((?:\\[^]|[^\\()]|\((?:\\[^]|[^\\()])*\))*(?:\)|$)/g, (string) => " ".repeat(string.length));

/** The object that was opened last in what is written before some place: its number, and where its header ends. */
function openedIn(before: string): { number: number; start: number } | null {
  for (let at = before.lastIndexOf("obj"); at >= 0; at = at ? before.lastIndexOf("obj", at - 1) : -1) {
    const [, number] = /(\d+)\s+\d+\s+$/.exec(before.slice(Math.max(0, at - 32), at)) ?? [];
    if (number) return { number: Number(number), start: at + 3 };
  }
  return null;
}

/** The trim box `text` opens with. */
function trimIn(text: string): number[] | null {
  const found = TRIM.exec(text)?.slice(1).map(Number);
  if (!found?.every(Number.isFinite)) return null;
  const [a, b, c, d] = found as [number, number, number, number];
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

/** Where each page is to be cut, as [left, bottom, right, top] in the coordinates of its text, by the number of the page's object, which is `ref.num` of a page of pdf.js. */
export async function pdfTrims(data: Uint8Array): Promise<Map<number, number[]>> {
  /** What is written further on in the file is the newer, as a file that is changed may be added to. */
  const found = new Map<number, { at: number; trim: number[] | null }>();
  const tell = (number: number, at: number, trim: number[] | null): void => {
    if (at >= (found.get(number)?.at ?? 0)) found.set(number, { at, trim });
  };
  for (const at of placesOf(data, "/ObjStm")) {
    const head = latin1(data.subarray(at, at + 1024));
    const own = latin1(data.subarray(Math.max(0, at - 1024), at));
    const dictionary = own.slice(own.lastIndexOf(" obj") + 1) + head.slice(0, Math.max(0, head.indexOf("stream")));
    const [, count] = /\/N\s+(\d+)/.exec(dictionary) ?? [];
    const [, first] = /\/First\s+(\d+)/.exec(dictionary) ?? [];
    const start = /stream\r?\n/.exec(head);
    if (!count || !first || !start) continue;
    const from = at + start.index + start[0].length;
    const packed = data.subarray(from, endOf(data, from, dictionary));
    const text = latin1(dictionary.includes("/FlateDecode") ? await inflated(packed) : packed);
    const index = text.slice(0, Number(first)).trim().split(/\s+/).map(Number);
    // The file may say it has more than it does.
    const held = Math.min(Number(count), Math.floor(index.length / 2));
    for (let i = 0; i < held; i += 1) {
      const written = text.slice(Number(first) + index[i * 2 + 1]!, i + 1 < held ? Number(first) + index[i * 2 + 3]! : undefined);
      const object = written.includes("/TrimBox") ? withoutStrings(written) : "";
      // The colours a page's boxes are shown in go by the same names.
      const trim = [...object.matchAll(/\/TrimBox/g)].map((one) => trimIn(object.slice(one.index))).find(Boolean);
      tell(index[i * 2]!, at, trim ?? null);
    }
  }
  for (const at of placesOf(data, "/TrimBox")) {
    const before = latin1(data.subarray(Math.max(0, at - REACH), at));
    const opened = openedIn(before);
    const trim = trimIn(latin1(data.subarray(at, at + 200)));
    if (opened && trim && withoutStrings(`${before.slice(opened.start)}/`).endsWith("/")) tell(opened.number, at, trim);
  }
  // A page that is written anew may no longer say, or only where else to look.
  for (const at of placesOf(data, "/Page")) {
    if (!/^\/Page(?![A-Za-z])/.test(latin1(data.subarray(at, at + 6)))) continue;
    const before = latin1(data.subarray(Math.max(0, at - REACH), at));
    const opened = openedIn(before);
    if (!opened) continue;
    const own = withoutStrings(before.slice(opened.start) + latin1(data.subarray(at, at + REACH)).split("endobj")[0]!);
    if (/\/Type\s*\/Page(?![A-Za-z])/.test(own) && !own.includes("endobj") && ![...own.matchAll(/\/TrimBox/g)].some((one) => trimIn(own.slice(one.index)))) tell(opened.number, at, null);
  }
  return new Map([...found].flatMap(([number, { trim }]) => (trim ? [[number, trim] as const] : [])));
}
