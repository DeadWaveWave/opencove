/**
 * The top-level input keys each Control Surface operation accepts on the wire, read from its zod
 * schema. A released Worker's manifest is the compatibility baseline: a key a newer CLI sends that
 * the baseline lacks must be gated (`src/app/cli/core/wireFeatures.ts`).
 */
export type UnknownKeys = 'strict' | 'strip' | 'passthrough' | 'mixed'

export interface WireInputShape {
  contract: 'schema' | 'legacy'
  /** Sorted top-level keys across every object branch of the input; empty for legacy operations. */
  keys: string[]
  /**
   * What the Worker does with a key it does not know: refuse (strict) or silently drop (strip).
   * Absent when the input is not an object (e.g. `null`, a record).
   */
  unknownKeys?: UnknownKeys
  /**
   * Keys whose every branch accepts a fixed set of values (a literal or an enum, such as the `kind`
   * of a discriminated union), with those values sorted. A value the baseline lacks is gated too.
   */
  values?: Record<string, string[]>
}

export type WireInputManifest = Record<string, WireInputShape>

interface ZodLike {
  _zod: { def: Record<string, unknown> & { type: string } }
}

function objectBranches(schema: ZodLike, out: ZodLike[] = []): ZodLike[] {
  const def = schema._zod.def
  switch (def.type) {
    case 'object':
      out.push(schema)
      break
    case 'union':
      for (const option of def.options as ZodLike[]) {
        objectBranches(option, out)
      }
      break
    case 'intersection':
      objectBranches(def.left as ZodLike, out)
      objectBranches(def.right as ZodLike, out)
      break
    case 'optional':
    case 'nullable':
    case 'default':
    case 'prefault':
    case 'readonly':
    case 'nonoptional':
    case 'catch':
      objectBranches(def.innerType as ZodLike, out)
      break
    case 'pipe':
      objectBranches(def.in as ZodLike, out)
      break
    case 'lazy':
      objectBranches((def.getter as () => ZodLike)(), out)
      break
    default:
      break
  }
  return out
}

const WRAPPERS = ['optional', 'nullable', 'default', 'prefault', 'readonly', 'nonoptional', 'catch']

/** The values a key's schema accepts when it is a literal or an enum; undefined otherwise. */
function fixedValues(schema: ZodLike): string[] | undefined {
  const def = schema._zod.def
  if (WRAPPERS.includes(def.type)) {
    return fixedValues(def.innerType as ZodLike)
  }
  if (def.type === 'literal') {
    return (def.values as unknown[]).map(String)
  }
  if (def.type === 'enum') {
    return Object.values(def.entries as Record<string, unknown>).map(String)
  }
  return undefined
}

function unknownKeysOf(object: ZodLike): Exclude<UnknownKeys, 'mixed'> {
  const catchall = object._zod.def.catchall as ZodLike | undefined
  if (!catchall) {
    return 'strip'
  }
  return catchall._zod.def.type === 'never' ? 'strict' : 'passthrough'
}

export function wireInputManifest(
  operations: readonly { id: string; contract: string; input?: unknown }[],
): WireInputManifest {
  const manifest: WireInputManifest = {}
  for (const operation of [...operations].sort((a, b) => a.id.localeCompare(b.id))) {
    if (operation.contract !== 'schema') {
      manifest[operation.id] = { contract: 'legacy', keys: [] }
      continue
    }
    const branches = objectBranches(operation.input as ZodLike)
    const keys = new Set<string>()
    // null: some branch accepts any value for the key.
    const fixed = new Map<string, Set<string> | null>()
    for (const branch of branches) {
      for (const [key, schema] of Object.entries(
        branch._zod.def.shape as Record<string, ZodLike>,
      )) {
        keys.add(key)
        const values = fixedValues(schema)
        const known = fixed.get(key)
        if (!values || known === null) {
          fixed.set(key, null)
          continue
        }
        fixed.set(key, new Set([...(known ?? []), ...values]))
      }
    }
    const values = Object.fromEntries(
      [...fixed]
        .filter((entry): entry is [string, Set<string>] => entry[1] !== null)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, set]) => [key, [...set].sort()]),
    )
    const modes = new Set(branches.map(unknownKeysOf))
    manifest[operation.id] = {
      contract: 'schema',
      keys: [...keys].sort(),
      ...(modes.size ? { unknownKeys: modes.size === 1 ? [...modes][0] : 'mixed' } : {}),
      ...(Object.keys(values).length ? { values } : {}),
    }
  }
  return manifest
}
