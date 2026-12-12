// @vitest-environment node
import { expect, it, vi } from 'vitest'
import {
  linesAfterForTests as linesAfter,
  waitForTerminal,
} from '../../../src/app/cli/commands/terminalRun'
import { turnWaitProgress } from '../../../src/app/cli/core/agentTurnComposition'
import type { CliError } from '../../../src/app/cli/core/errors'
import { shellWord } from '../../../src/shared/utils/shellWord'
import { renderShellCommand } from '../../../src/shared/utils/shellCommand'

it('reads the lines printed after the baseline', () => {
  const baseline = { count: 2, last: 'ready' }
  expect(linesAfter(['build', 'ready', 'PASS'], baseline, false)).toEqual(['PASS'])
  // A rewritten last line counts as new output.
  expect(linesAfter(['build', '60%'], { count: 2, last: '50%' }, false)).toEqual(['60%'])
  // A capped history: the baseline's last line is found again by content.
  expect(linesAfter(['ready', 'PASS', 'done'], baseline, true)).toEqual(['PASS', 'done'])
})

it('never answers with old output when the baseline line is gone from a full history', () => {
  // "PASS" was printed by an earlier run, before the wait started; the baseline line was
  // rewritten, so it is not found. The old line must not match.
  const lines = ['PASS (earlier run)', 'compiling', 'compiling 2']
  expect(linesAfter(lines, { count: 3, last: 'waiting' }, true)).toEqual([])
})

it('prints the resume command on stderr as the caller’s shell reads it', async () => {
  const resumeCommand = `opencove terminal wait --node term-1 --until ${shellWord("output:it's $x")}`
  for (const [shell, expected] of [
    ['posix', resumeCommand],
    ['powershell', renderShellCommand(resumeCommand, 'powershell')],
  ] as const) {
    let stderr = ''
    const ctx = {
      invoke: vi.fn(),
      io: { env: { OPENCOVE_SHELL: shell }, stderr: { write: (s: string) => void (stderr += s) } },
    } as unknown as Parameters<typeof waitForTerminal>[0]
    const start = {
      id: 'term-1',
      terminal: { sessionId: 's-1', state: 'running' },
    } as unknown as Parameters<typeof waitForTerminal>[1]
    const error = await waitForTerminal(ctx, start, {
      until: { kind: 'exit' },
      timeoutMs: 0,
      resumeCommand,
      announce: true,
    }).catch((e: CliError) => e)
    expect(stderr).toContain(`continue with: ${expected} (`)
    expect((error as CliError).hint).toBe(`Keep waiting: ${expected}`)
  }
  expect(renderShellCommand(resumeCommand, 'powershell')).toContain("'output:it''s $x'")
})

it('prints the agent turn resume command for the caller’s shell', () => {
  const ids = { nodeId: "it's", turnId: 'turn-1' }
  expect(turnWaitProgress(ids, { OPENCOVE_SHELL: 'powershell' })).toContain(
    'opencove agent wait --node "it\'s" --turn turn-1',
  )
  expect(
    turnWaitProgress({ ...ids, nodeId: "it's $x" }, { OPENCOVE_SHELL: 'powershell' }),
  ).toContain("--node 'it''s $x'")
})
