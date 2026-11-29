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

describe('invariant I1: the renderer cannot write agent exit fields beside the Worker', () => {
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
