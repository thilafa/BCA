/**
 * The three Reflect metadata calls tsyringe (a dependency of @peculiar/x509) makes. tsyringe refuses to load
 * without them; BCA's certificate code injects nothing by constructor, so a small WeakMap store is enough and
 * no polyfill package is needed. Installed only when the global Reflect does not already provide them.
 */
type Key = string | symbol
const stores = new WeakMap<object, Map<Key, unknown>>()

export function installReflectMetadata(): void {
  const reflect = Reflect as unknown as Record<string, unknown>
  if (typeof reflect.getMetadata === 'function') return
  const getOwnMetadata = (key: Key, target: object): unknown => stores.get(target)?.get(key)
  Object.assign(reflect, {
    defineMetadata(key: Key, value: unknown, target: object): void {
      let store = stores.get(target)
      if (!store) stores.set(target, (store = new Map()))
      store.set(key, value)
    },
    getOwnMetadata,
    getMetadata(key: Key, target: object): unknown {
      for (let t: object | null = target; t !== null; t = Object.getPrototypeOf(t) as object | null) {
        const store = stores.get(t)
        if (store?.has(key)) return store.get(key)
      }
      return undefined
    }
  })
}
