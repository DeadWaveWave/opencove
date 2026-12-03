import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAppError, isIpcInvokeResult } from '../../../src/shared/errors/appError'

export async function invokeHandledIpc<TResult>(
  handler: ((...args: unknown[]) => unknown) | undefined,
  ...args: unknown[]
): Promise<TResult> {
  const result = await handler?.(...args)

  if (isIpcInvokeResult<TResult>(result)) {
    if (result.ok) {
      return result.value
    }

    throw createAppError(result.error)
  }

  return result as TResult
}

// The Main composition adopts persisted roots and writes a marker into userData (#889): a test that
// registers it needs a userData folder of its own, not a shared fake path.
const userDataDirs: string[] = []

export function createTestUserDataDir(): string {
  const directory = mkdtempSync(join(tmpdir(), 'opencove-ipc-user-data-'))
  userDataDirs.push(directory)
  return directory
}

export function removeTestUserDataDirs(): void {
  for (const directory of userDataDirs.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
}
