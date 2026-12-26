/** What was made before for one of `owner`, or what is made of it now, to be made again where that fails. */
export function remembered<O extends object, K, V>(cache: WeakMap<O, Map<K, Promise<V>>>, owner: O, key: K, make: () => Promise<V>): Promise<V> {
  const known = cache.get(owner) ?? new Map<K, Promise<V>>();
  cache.set(owner, known);
  const own = known.get(key) ?? make();
  known.set(key, own);
  own.catch(() => known.delete(key));
  return own;
}
