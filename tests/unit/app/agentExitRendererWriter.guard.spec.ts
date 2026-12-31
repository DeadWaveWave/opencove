import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = resolve('src')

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
// exit to record.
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

  it('has no renderer module that applies the plan of an exit', () => {
    const users = sourceFiles(SRC)
      .filter(file => /planAgentSessionExit/.test(readFileSync(file, 'utf8')))
      .map(file => relative(SRC, file).split(sep).join('/'))
      .toSorted()
    expect(users).toEqual([
      // The domain owns the plan and the Worker's recorder applies it.
      'contexts/agent/domain/agentRuntimeStatus.ts',
      'contexts/agent/domain/index.ts',
      'contexts/workspace/application/nodeControl/nodeSessionExit.ts',
    ])
  })
})
