import type { PersistWriteResult } from '../../../shared/contracts/dto'
import type { EffectiveAppStateWrite } from './write'
import { createAppErrorDescriptor } from '../../../shared/errors/appError'

/**
 * What a store returns inside its own process. SQLite adds the state it actually wrote; the store
 * of a remote Worker has none to add, because `persistWriteWireResult` removes it before sending.
 */
export type InternalPersistWriteResult = PersistWriteResult & {
  effectiveState?: EffectiveAppStateWrite['effectiveState']
}

export function persistWriteWireResult(result: InternalPersistWriteResult): PersistWriteResult {
  const { effectiveState: _effectiveState, ...wire } = result
  return wire
}

export function invalidStateResult(debugMessage: string): PersistWriteResult {
  return {
    ok: false,
    reason: 'unknown',
    error: createAppErrorDescriptor('persistence.invalid_state', { debugMessage }),
  }
}
