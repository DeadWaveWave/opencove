import * as z from 'zod'

/** One reason an input was refused, at the path of the field that has to change. */
export type InputIssue = {
  path: PropertyKey[]
  code: string
  message: string
  /** What the field takes: the type, the choices, or the keys of an object. */
  expected?: unknown
  values?: unknown
  allowedKeys?: string[]
  hint?: string
}

function distance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 0; i < a.length; i++) {
    const next = [i + 1]
    for (let j = 0; j < b.length; j++) {
      next.push(Math.min(next[j] + 1, row[j + 1] + 1, row[j] + Number(a[i] !== b[j])))
    }
    row = next
  }
  return row[b.length]
}

function unknownKeyIssue(path: PropertyKey[], key: string, allowedKeys: string[]): InputIssue {
  const closest = allowedKeys.toSorted((a, b) => distance(key, a) - distance(key, b))[0]
  const suggestion = closest && distance(key, closest) <= 2 ? closest : undefined
  return {
    path: [...path, key],
    code: 'unrecognized_keys',
    allowedKeys,
    message: `Unknown key "${key}".${suggestion ? ` Did you mean "${suggestion}"?` : ''} Allowed keys: ${allowedKeys.join(', ')}`,
    ...(suggestion === 'space'
      ? {
          hint: 'Use a space locator, for example: {"space":{"kind":"spaceId","spaceId":"…"}}',
        }
      : {}),
  }
}

/** The keys that `schema` refuses in `value`, at any depth a single branch leads to. */
function unknownKeyIssues(schema: unknown, value: unknown, path: PropertyKey[]): InputIssue[] {
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault
  ) {
    return unknownKeyIssues(schema.unwrap(), value, path)
  }
  if (!value || typeof value !== 'object') {
    return []
  }
  if (schema instanceof z.ZodArray) {
    return Array.isArray(value)
      ? value.flatMap((item, index) => unknownKeyIssues(schema.element, item, [...path, index]))
      : []
  }
  if (Array.isArray(value)) {
    return []
  }
  if (schema instanceof z.ZodDiscriminatedUnion) {
    const { discriminator } = schema.def
    const branch = schema.options.find(
      option =>
        option instanceof z.ZodObject &&
        option.shape[discriminator].safeParse((value as Record<string, unknown>)[discriminator])
          .success,
    )
    return unknownKeyIssues(branch, value, path)
  }
  if (!(schema instanceof z.ZodObject)) {
    return []
  }
  const allowedKeys = Object.keys(schema.shape)
  const strict = schema.def.catchall instanceof z.ZodNever
  return Object.entries(value).flatMap(([key, item]) =>
    Object.hasOwn(schema.shape, key)
      ? unknownKeyIssues(schema.shape[key], item, [...path, key])
      : strict
        ? [unknownKeyIssue(path, key, allowedKeys)]
        : [],
  )
}

/** An issue of a union is that of the one branch whose outer shape the value has, if there is one. */
function namedIssues(issue: z.core.$ZodIssue): InputIssue[] {
  if (issue.code === 'invalid_union') {
    const [branch, ...others] = issue.errors.filter(issues =>
      issues.every(({ path }) => path.length > 0),
    )
    if (branch && !others.length) {
      return branch
        .flatMap(namedIssues)
        .map(inner => ({ ...inner, path: [...issue.path, ...inner.path] }))
    }
  }
  const { input: _refused, ...described } = issue
  return [described]
}

/**
 * Why `schema` refused `input`, for the Worker and the CLI alike. Unknown keys come alone: a
 * misspelled key also leaves the right one missing. Issues never hold the refused value.
 */
export function describeInputIssues(
  schema: z.ZodType,
  input: unknown,
  error: z.ZodError,
): InputIssue[] {
  const unknown = unknownKeyIssues(schema, input, [])
  return unknown.length ? unknown : error.issues.flatMap(namedIssues)
}

/** The first issues as one line. */
export function inputIssuesText(issues: readonly InputIssue[]): string {
  const shown = issues
    .slice(0, 3)
    .map(({ path, message }) => (path.length ? `${path.map(String).join('.')}: ` : '') + message)
  return issues.length > 3 ? `${shown.join('; ')}; and ${issues.length - 3} more` : shown.join('; ')
}
