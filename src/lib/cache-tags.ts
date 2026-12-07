/**
 * Who hears that a cache tag was cleared. Kept apart from ./cache.ts so model hooks and the place-rows cache can use it
 * without loading (or depending on mocks of) the cache module. One registry per process (see ./cache.ts on bundles).
 */
type Listener = () => void;
const listeners = ((globalThis as typeof globalThis & { __tkCacheTagListeners?: Map<string, Set<Listener>> }).__tkCacheTagListeners ??= new Map());

export function onTagInvalidated(tag: string, listener: Listener): void {
  const set = listeners.get(tag) ?? new Set<Listener>();
  set.add(listener);
  listeners.set(tag, set);
}

/** Tell every listener of these tags. `invalidateTags` in ./cache.ts calls this; a Location write calls it with "locations". */
export function notifyTagsInvalidated(tags: readonly string[]): void {
  for (const tag of new Set(tags)) for (const listener of listeners.get(tag) ?? []) listener();
}
