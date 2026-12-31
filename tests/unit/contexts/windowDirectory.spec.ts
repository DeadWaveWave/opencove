import { describe, expect, it } from 'vitest'
import { resolveDirectoryMismatch } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windowDirectory'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'

const window = (
  kind: TerminalNodeData['kind'],
  executionDirectory: string | null,
  expectedDirectory: string | null,
): TerminalNodeData =>
  ({
    kind,
    ...(kind === 'agent'
      ? { agent: { executionDirectory: executionDirectory ?? '', expectedDirectory } }
      : { agent: null, executionDirectory, expectedDirectory }),
  }) as TerminalNodeData

describe('resolveDirectoryMismatch', () => {
  it.each(['agent', 'terminal'] as const)('names both directories of an %s elsewhere', kind => {
    expect(resolveDirectoryMismatch(window(kind, '/repo', '/repo/review'))).toEqual({
      executionDirectory: '/repo',
      expectedDirectory: '/repo/review',
    })
  })

  it.each([
    ['another spelling of the directory', window('terminal', '/repo', '/repo/')],
    ['another letter case on a Windows drive', window('agent', 'C:\\Repo', 'c:/repo')],
    ['no recorded execution directory', window('agent', null, '/repo')],
    ['no recorded expected directory', window('terminal', '/repo', null)],
    ['a window that runs nowhere', window('note', '/repo', '/repo/review')],
  ])('is none for %s', (_case, data) => {
    expect(resolveDirectoryMismatch(data)).toBeNull()
  })
})
