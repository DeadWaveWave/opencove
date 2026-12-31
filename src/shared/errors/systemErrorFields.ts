/**
 * The system-call evidence of an error (`code`, `errno`, `syscall`), as Node sets them on a
 * failed system call. Only short identifier-like values are kept: a path, argv or environment
 * value never fits, so the result can be written to a log or sent across a process boundary.
 */
export type SystemErrorFields = {
  code?: string
  errno?: number
  syscall?: string
}

const SYSTEM_IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,63}$/

function readField(error: unknown, key: keyof SystemErrorFields): unknown {
  if ((typeof error !== 'object' && typeof error !== 'function') || error === null) {
    return undefined
  }
  try {
    return (error as Record<string, unknown>)[key]
  } catch {
    return undefined
  }
}

export function isSystemErrorIdentifier(value: unknown): value is string {
  return typeof value === 'string' && SYSTEM_IDENTIFIER.test(value)
}

export function isSystemErrorNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

export function systemErrorFields(error: unknown): SystemErrorFields {
  const code = readField(error, 'code')
  const errno = readField(error, 'errno')
  const syscall = readField(error, 'syscall')
  return {
    ...(isSystemErrorIdentifier(code) ? { code } : {}),
    ...(isSystemErrorNumber(errno) ? { errno } : {}),
    ...(isSystemErrorIdentifier(syscall) ? { syscall } : {}),
  }
}

/**
 * What a log may say about an unexpected error: its type and its system-call evidence, taken from
 * the error or, for a wrapper such as a failed `fetch`, from its cause. Never its message.
 */
export function errorEvidence(error: unknown): { name: string } & SystemErrorFields {
  const own = systemErrorFields(error)
  return {
    name:
      error instanceof Error
        ? isSystemErrorIdentifier(error.name)
          ? error.name
          : 'Error'
        : typeof error,
    ...(Object.keys(own).length > 0 || !(error instanceof Error)
      ? own
      : systemErrorFields(error.cause)),
  }
}
