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

/** What is unpacked, or nothing where it is damaged, locked or too much, as a part of it may say what is not so. */
async function unpacked(data: Uint8Array): Promise<Uint8Array | null> {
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
    return null;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** What a stream holds; the end of a line may stand before the word that closes it, and is told from its last bytes only by trying. */
async function inflated(data: Uint8Array): Promise<Uint8Array> {
  const [last, before] = [data.at(-1), data.at(-2)];
  const breaks = last === 10 && before === 13 ? [2, 1, 0] : last === 10 || last === 13 ? [1, 0] : [0];
  for (const length of breaks) {
    const out = await unpacked(data.subarray(0, data.length - length));
    if (out) return out;
  }
  return new Uint8Array(0);
}

const NUMBER = "\\s*([-+]?[\\d.]+)";
const TRIM = new RegExp(`/TrimBox\\s*\\[${NUMBER}${NUMBER}${NUMBER}${NUMBER}\\s*\\]`);
/** The dictionary of a page is no longer than this on either side of the word that says it is one. */
const REACH = 65536;

/**
 * What a dictionary says itself, with a space for each letter of its strings and comments, which may say anything, and of
 * the dictionaries within it, which speak of something else; a string that is still open has all of the rest.
 */
function ownWords(text: string): string {
  let out = "";
  let depth = 0;
  for (let at = 0; at < text.length; ) {
    let end = at + 1;
    let isOwn = false;
    if (text[at] === "%") while (end < text.length && !/[\r\n]/.test(text[end]!)) end += 1;
    else if (text[at] === "(") {
      for (let open = 1; open && end < text.length; end += 1) {
        if (text[end] === "\\") end += 1;
        else if (text[end] === "(") open += 1;
        else if (text[end] === ")") open -= 1;
      }
    } else if (text.startsWith("<<", at) || text.startsWith(">>", at)) {
      depth += text[at] === "<" ? 1 : -1;
      end += 1;
    } else isOwn = depth <= 1;
    end = Math.min(end, text.length);
    out += isOwn ? text[at]! : " ".repeat(end - at);
    at = end;
  }
  return out;
}

/** The object that was opened last in what is written before some place: its number, and where its header ends. */
function openedIn(before: string): { number: number; start: number } | null {
  for (let at = before.lastIndexOf("obj"); at >= 0; at = at ? before.lastIndexOf("obj", at - 1) : -1) {
    const [, number] = /(\d+)\s+\d+\s+$/.exec(before.slice(Math.max(0, at - 32), at)) ?? [];
    if (number) return { number: Number(number), start: at + 3 };
  }
  return null;
}

/** The trim box a dictionary gives in its own words. */
function trimIn(own: string): number[] | null {
  const found = TRIM.exec(own)?.slice(1).map(Number);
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
      tell(index[i * 2]!, at, written.includes("/TrimBox") ? trimIn(ownWords(written)) : null);
    }
  }
  for (const at of placesOf(data, "/Page")) {
    if (!/^\/Page(?![A-Za-z])/.test(latin1(data.subarray(at, at + 6)))) continue;
    const before = latin1(data.subarray(Math.max(0, at - REACH), at));
    const opened = openedIn(before);
    if (!opened) continue;
    // Its strings and comments go first, as they may have the word that closes an object.
    const all = ownWords(before.slice(opened.start) + latin1(data.subarray(at, at + REACH)));
    const closed = all.indexOf("endobj");
    const own = closed < 0 ? all : all.slice(0, closed);
    // A page that is written anew may no longer say, or only where else to look.
    if (/\/Type\s*\/Page(?![A-Za-z])/.test(own) && (closed < 0 || closed > before.length - opened.start)) tell(opened.number, at, trimIn(own));
  }
  return new Map([...found].flatMap(([number, { trim }]) => (trim ? [[number, trim] as const] : [])));
}
