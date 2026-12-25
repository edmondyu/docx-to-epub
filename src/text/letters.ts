/** Letters and digits alone, as the two files space and punctuate alike but store it differently. */
export const lettersOf = (text: string): string => text.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");
