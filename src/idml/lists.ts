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

/** The longest run of some things, each of which may follow the one before it. */
export function longestChain<T>(all: T[], mayFollow: (before: T, after: T) => boolean): T[] {
  if (!all.length) return [];
  const best = all.map(() => ({ length: 1, from: -1 }));
  all.forEach((one, at) => {
    for (let i = 0; i < at; i += 1) if (best[i]!.length >= best[at]!.length && mayFollow(all[i]!, one)) best[at] = { length: best[i]!.length + 1, from: i };
  });
  const chain: T[] = [];
  for (let at = best.reduce((most, one, i) => (one.length > best[most]!.length ? i : most), 0); at >= 0; at = best[at]!.from) chain.unshift(all[at]!);
  return chain;
}
