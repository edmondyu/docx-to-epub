/** Letters and digits alone, as the two files space and punctuate alike but store it differently. */
export const lettersOf = (text: string): string => text.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");
/** All but the room between, in plain letters. */
export const unspaced = (text: string): string => text.normalize("NFKC").replace(/\s/g, "");
/** What has a letter to it, and is not only spaces and signs. */
export const HAS_LETTERS = /[\p{L}\p{N}]/u;
