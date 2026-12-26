/** Adds to the list a map holds under a key. */
export function append<K, V>(lists: Map<K, V[]>, key: K, ...values: V[]): void {
  const own = lists.get(key);
  if (own) own.push(...values);
  else lists.set(key, values);
}

/** The numbers of pages, each once and in order. */
export const pagesOf = (numbers: number[]): number[] => [...new Set(numbers)].sort((a, b) => a - b);

/** The value in the middle, the larger of two. */
export const middleOf = (values: number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** What was counted most often, the first of two. */
export const mainOf = <K>(counts: Map<K, number>): K | undefined => [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
