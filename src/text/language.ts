export const isChinese = (language: string): boolean => /^zh\b/i.test(language);
/** Whether Chinese is in simplified characters. */
export const isHans = (language: string): boolean => /hans|cn|sg/i.test(language);
export const isJapanese = (language: string): boolean => /^ja\b/i.test(language);

/** What something is called in the language of a book. */
export const inLanguage = (language: string, { hant, hans, ja, other }: { hant: string; hans: string; ja: string; other: string }): string =>
  isChinese(language) ? (isHans(language) ? hans : hant) : isJapanese(language) ? ja : other;
