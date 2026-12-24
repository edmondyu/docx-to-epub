// Bare URLs in body text become links: text nodes only, never inside a heading or a link.
// The URL characters are ASCII, so full-width punctuation after an address ends it.

const URL_PATTERN = /https?:\/\/(?:[A-Za-z0-9\-._~:/?#[\]@!$*+,;=%()]|&amp;)+/g;
const LINK_BLOCK = /^<(\/?)(h[1-6]|a)\b/i;

const count = (text: string, c: string): number => text.split(c).length - 1;

/** The address without the sentence punctuation and unbalanced closing brackets after it. */
export function trimUrl(match: string): string {
  let url = match;
  while (url) {
    // Unlike the Python, which peels its ; alone, a final &amp; is left whole outside the link.
    if (url.endsWith("&amp;")) {
      url = url.slice(0, -"&amp;".length);
      continue;
    }
    const c = url.slice(-1);
    const trailing =
      ".,;:!?'".includes(c) ||
      (c === ")" && count(url, "(") < count(url, ")")) ||
      (c === "]" && count(url, "[") < count(url, "]"));
    if (!trailing) break;
    url = url.slice(0, -1);
  }
  return url;
}

export function autolink(html: string): { html: string; count: number } {
  let links = 0;
  let depth = 0;
  const link = (match: string): string => {
    const url = trimUrl(match);
    // A bare scheme is left alone, its colon already trimmed above.
    if (!/^https?:\/\/./.test(url)) return match;
    links += 1;
    return `<a href="${url}">${url}</a>${match.slice(url.length)}`;
  };
  const out = html
    .split(/(<[^>]*>)/)
    .map((piece) => {
      if (!piece.startsWith("<")) return depth ? piece : piece.replace(URL_PATTERN, link);
      const block = LINK_BLOCK.exec(piece);
      if (block && !piece.endsWith("/>")) depth = Math.max(0, depth + (block[1] ? -1 : 1));
      return piece;
    })
    .join("");
  return { html: out, count: links };
}
