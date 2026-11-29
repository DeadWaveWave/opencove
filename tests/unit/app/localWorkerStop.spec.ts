import { describe, expect, it } from 'vitest'
import {
  resolveWorkerStopMethod,
  type WorkerStopMethod,
} from '../../../src/app/main/worker/localWorkerStop'

type Row = {
  platform: NodeJS.Platform
  mode: 'graceful' | 'abort'
  ready: boolean
  ipcConnected: boolean
  expected: WorkerStopMethod
}

const rows: Row[] = [
  // Windows: a cooperative request only for a ready Worker whose channel is open.
  { platform: 'win32', mode: 'graceful', ready: true, ipcConnected: true, expected: 'ipc-request' },
  { platform: 'win32', mode: 'abort', ready: true, ipcConnected: true, expected: 'terminate' },
  { platform: 'win32', mode: 'graceful', ready: false, ipcConnected: true, expected: 'terminate' },
  { platform: 'win32', mode: 'graceful', ready: true, ipcConnected: false, expected: 'terminate' },
  { platform: 'win32', mode: 'graceful', ready: false, ipcConnected: false, expected: 'terminate' },
  { platform: 'win32', mode: 'abort', ready: false, ipcConnected: false, expected: 'terminate' },
  // macOS and Linux: always the signal, whatever else is true.
  { platform: 'darwin', mode: 'graceful', ready: true, ipcConnected: true, expected: 'signal' },
  { platform: 'darwin', mode: 'abort', ready: false, ipcConnected: false, expected: 'signal' },
  { platform: 'linux', mode: 'graceful', ready: true, ipcConnected: false, expected: 'signal' },
  { platform: 'linux', mode: 'graceful', ready: false, ipcConnected: false, expected: 'signal' },
  { platform: 'linux', mode: 'abort', ready: true, ipcConnected: true, expected: 'signal' },
]

describe('resolveWorkerStopMethod', () => {
  it.each(rows)(
    '$platform $mode ready=$ready ipcConnected=$ipcConnected -> $expected',
    ({ expected, ...input }) => {
      expect(resolveWorkerStopMethod(input)).toBe(expected)
    },
  )
})
