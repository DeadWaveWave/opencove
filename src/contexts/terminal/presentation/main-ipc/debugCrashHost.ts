import { isTestGateEnabled } from '../../../../shared/runtime/testGate'

export function isDebugCrashHostEnabled(): boolean {
  return isTestGateEnabled()
}
