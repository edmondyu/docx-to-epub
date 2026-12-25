/** Adds to the list a map holds under a key. */
export function append<K, V>(lists: Map<K, V[]>, key: K, ...values: V[]): void {
  const own = lists.get(key);
  if (own) own.push(...values);
  else lists.set(key, values);
}
