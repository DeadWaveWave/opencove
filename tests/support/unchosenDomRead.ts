/**
 * `.ts` specs run without a DOM. Code under test that asks `typeof window` first then skips its
 * browser branch, and the spec passes without having tested it. So a spec that has not chosen an
 * environment fails when repository code reads one of these globals, the ones `src/` tests for.
 * `navigator` is among them because Node has one of its own, with other values.
 */
const DOM_GLOBALS = [
  'window',
  'document',
  'navigator',
  'ResizeObserver',
  'MutationObserver',
  'IntersectionObserver',
  'Element',
  'CSS',
] as const

/** Puts a recording accessor in place of each DOM global of `target`; returns what was read. */
export function recordDomReads(target: object): ReadonlySet<string> {
  const reads = new Set<string>()
  for (const name of DOM_GLOBALS) {
    const own: unknown = Reflect.get(target, name)
    Object.defineProperty(target, name, {
      configurable: true,
      get: () => {
        const caller = new Error().stack?.split('\n')[2]?.trim() ?? ''
        // Libraries probe for a DOM when they load; that is theirs to handle.
        if (!caller.includes('node_modules')) {
          reads.add(`${name} ${caller}`)
        }
        return own
      },
      // A fixture that installs its own replaces the accessor.
      set: value => {
        Object.defineProperty(target, name, {
          configurable: true,
          enumerable: true,
          writable: true,
          value,
        })
      },
    })
  }
  return reads
}
