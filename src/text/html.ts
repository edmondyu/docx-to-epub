const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "\"": "&quot;",
  "'": "&apos;",
};

export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

const UNESCAPES = new Map(Object.entries(ESCAPES).map(([c, entity]) => [entity, c]));

/** The inverse of escapeHtml, for text read back out of built markup. */
export const unescapeHtml = (html: string): string =>
  html.replace(/&(?:amp|lt|gt|quot|apos);/g, (entity) => UNESCAPES.get(entity)!);

/** The markup's text with every tag removed, entities left as they are. */
export const stripTags = (html: string): string => html.replace(/<[^>]+>/g, "");
