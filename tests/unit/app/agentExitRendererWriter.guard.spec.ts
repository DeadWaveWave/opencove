import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  createLegacyAgentExitWriter,
  writeLegacyAgentExit,
  type LegacyExitWritePermit,
} from '../../../src/app/renderer/shell/hooks/legacyAgentExitWriter'

const SRC = resolve('src')
const WRITER = join('app', 'renderer', 'shell', 'hooks', 'legacyAgentExitWriter.ts')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return sourceFiles(path)
    }
    return /\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts') ? [path] : []
  })
}

type FieldWrite = { fn: string; line: number }

/**
 * Finds object literals that write an exit outcome: a `status` of exited or failed together with
 * `endedAt` or `exitCode` within the same neighbourhood. Keyed on the written fields, not on names.
 */
function findExitFieldWrites(source: string): FieldWrite[] {
  const lines = source.split('\n')
  const found: FieldWrite[] = []
  lines.forEach((text, index) => {
    const writesStatus =
      /status\s*:[^\n]*'(exited|failed)'/.test(text) ||
      (/status\s*:\s*\(?\s*$/.test(text) &&
        /'(exited|failed)'/.test(lines.slice(index, index + 4).join('\n')))
    if (!writesStatus) {
      return
    }
    const around = lines.slice(Math.max(0, index - 8), index + 9).join('\n')
    if (!/\b(endedAt|exitCode)\s*:/.test(around)) {
      return
    }
    let fn = '<module>'
    for (let i = index; i >= 0; i--) {
      const match = /function\s+(\w+)|const\s+(\w+)\s*=\s*useCallback/.exec(lines[i])
      if (match) {
        fn = match[1] ?? match[2]
        break
      }
    }
    found.push({ fn, line: index + 1 })
  })
  return found
}

// Writers of a failed node that are not PTY exits. A launch that never produced a session has no
// exit to record, and a task history record is not a node.
const NOT_A_PTY_EXIT: { file: string; fn: string; reason: string }[] = [
  {
    file: 'contexts/agent/presentation/renderer/hydrateAgentNode.ts',
    fn: 'fallbackToFailedAgentTerminal',
    reason: 'Launch failure: the agent never produced a session, so no PTY exit exists.',
  },
  {
    file: 'contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useAgentNodeLifecycle.ts',
    fn: 'setAgentNodeFailure',
    reason: 'Launch failure: the agent never produced a session, so no PTY exit exists.',
  },
  {
    file: 'contexts/workspace/presentation/renderer/utils/agentSessionHistory.ts',
    fn: 'createTaskAgentSessionRecord',
    reason: 'Builds a task agent-session history record from a node, not a write to a node.',
  },
]

describe('invariant I1: the renderer cannot write agent exit fields beside the Worker', () => {
  it('flags a rogue renderer file that writes exit fields directly', () => {
    const rogue = readFileSync(
      resolve('tests/unit/app/fixtures/rogueExitWriter.fixture.ts'),
      'utf8',
    )
    expect(findExitFieldWrites(rogue)).toEqual([{ fn: 'markAgentExited', line: 11 }])
  })

  it('finds exit-field writes in renderer code only where a launch failure or a history record is built', () => {
    const rendererFiles = sourceFiles(SRC).filter(file => {
      const path = relative(SRC, file).split(sep).join('/')
      return (
        path.startsWith('app/renderer/') ||
        (path.startsWith('contexts/') && path.includes('/presentation/renderer/'))
      )
    })
    const writes = rendererFiles.flatMap(file =>
      findExitFieldWrites(readFileSync(file, 'utf8')).map(
        write => `${relative(SRC, file).split(sep).join('/')}#${write.fn}`,
      ),
    )
    const allowed = NOT_A_PTY_EXIT.map(entry => `${entry.file}#${entry.fn}`)
    expect([...new Set(writes)].toSorted()).toEqual(allowed.toSorted())
    for (const entry of NOT_A_PTY_EXIT) {
      expect(entry.reason.length).toBeGreaterThan(10)
    }
  })

  it('has exactly one module that builds exit-field patches, and it is the compat writer', () => {
    const writers = sourceFiles(SRC)
      .filter(file =>
        /planAgentSessionExit|updateWorkspacesWithAgentExit/.test(readFileSync(file, 'utf8')),
      )
      .map(file => relative(SRC, file).split(sep).join('/'))
      .filter(file => file.startsWith('app/renderer/') || file.startsWith('contexts/'))
      .toSorted()
    expect(writers).toEqual([
      'app/renderer/shell/hooks/legacyAgentExitWriter.ts',
      // The domain owns the plan; the Worker's recorder and the compat writer both use it.
      'contexts/agent/domain/agentRuntimeStatus.ts',
      'contexts/agent/domain/index.ts',
      'contexts/workspace/application/nodeControl/nodeSessionExit.ts',
    ])
    expect(WRITER.split(sep).join('/')).toBe('app/renderer/shell/hooks/legacyAgentExitWriter.ts')
  })

  it('marks the writer as the registered compat path', () => {
    expect(readFileSync(join(SRC, WRITER), 'utf8')).toContain(
      '@compat-file agent-exit-renderer-writer',
    )
  })

  it('refuses a write that holds a permit the gate did not mint', () => {
    const apply = vi.fn()
    const forged = {} as LegacyExitWritePermit
    expect(() => writeLegacyAgentExit(forged, { sessionId: 's', exitCode: 1 }, apply)).toThrow()
    expect(apply).not.toHaveBeenCalled()
  })

  it('does not type-check a write without a permit', () => {
    const event = { sessionId: 's', exitCode: 1 }
    // @ts-expect-error a bare event is not a permit; only the capability gate mints one
    const attempt = () => writeLegacyAgentExit(event, event, vi.fn())
    expect(attempt).toThrow()
  })

  it('mints no permit for a Worker that advertises the feature', async () => {
    const apply = vi.fn()
    const writer = createLegacyAgentExitWriter({
      readCapabilities: async () => ({ features: { agentExitObservationV1: true } }),
      apply,
    })
    await writer.onExit({ sessionId: 's', exitCode: 1 })
    expect(apply).not.toHaveBeenCalled()
  })

  it('mints a permit for a Worker without the feature and for an unreadable Worker', async () => {
    const apply = vi.fn()
    await createLegacyAgentExitWriter({
      readCapabilities: async () => ({ features: {} }),
      apply,
    }).onExit({ sessionId: 's', exitCode: 1 })
    await createLegacyAgentExitWriter({
      readCapabilities: async () => {
        throw new Error('unreachable')
      },
      apply,
    }).onExit({ sessionId: 's', exitCode: 1 })
    expect(apply).toHaveBeenCalledTimes(2)
  })
})
