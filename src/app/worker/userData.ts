import path from 'node:path'

function normalizeEnvPath(value: unknown): string | null {
  const normalized = typeof value === 'string' ? value.trim() : ''
  return normalized.length > 0 ? normalized : null
}

/**
 * The Worker never chooses a profile: its launcher passes `--user-data` (read by the caller) or sets
 * `OPENCOVE_USER_DATA_DIR`. Guessing here once attached an installed CLI to development data.
 */
export function resolveWorkerUserDataDir(): string {
  const explicit = normalizeEnvPath(process.env.OPENCOVE_USER_DATA_DIR)
  if (explicit) {
    return path.resolve(explicit)
  }

  throw new Error('--user-data or OPENCOVE_USER_DATA_DIR is required.')
}
