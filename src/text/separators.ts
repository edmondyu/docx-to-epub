/** How every scene break of asterisks, or of keyboard lines standing in for them, is set. */
export const SCENE_BREAK = "＊\u3000＊\u3000＊";

/** A scene break in place of blank lines or a drawing, marked so the conservation check knows it is not from the text. */
export const ADDED_BREAK = `<p class="star" data-source="break">${SCENE_BREAK}</p>`;

/**
 * Whether a line is a scene break the author typed as asterisks or a keyboard line, in any width and spacing.
 * A line of …… or —— is a silence within the text, and one of ____ may be a blank to fill in, so neither is one.
 */
export const isSceneBreak = (line: string): boolean =>
  /^(?:\*{3,}|-{3,}|={3,}|~{3,})$/.test(line.normalize("NFKC").replace(/\s+/g, ""));

/** Whether a line is only ornaments, which the author chose and which stay as they are. */
export const isOrnament = (line: string): boolean => /^[◆◇❖※⁂★☆✦✧✽❦❧✿❀\s]+$/u.test(line) && line.trim() !== "";
