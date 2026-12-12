// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { CliError } from '../../../src/app/cli/core/errors'
import { waitForTerminal, type TerminalNode } from '../../../src/app/cli/commands/terminalRun'

// The printed output is the snapshot text itself, one line per newline.
vi.mock('../../../src/app/cli/core/screenReplay', () => ({
  replayOutput: (snapshot: { serializedScreen: string }) => {
    const lines = snapshot.serializedScreen.split('\n')
    return { lines, rows: lines.length }
  },
}))

const node: TerminalNode = {
  id: 'node-123',
  kind: 'terminal',
  title: 'Dev server',
  projectId: 'project-123',
  spaceId: null,
  terminal: {
    state: 'running',
    sessionId: 'session-1',
    exitCode: null,
    startedAt: null,
    endedAt: null,
    command: null,
  },
} as unknown as TerminalNode

/** Each snapshot read returns the next screen (the last one repeats); null throws unreachable. */
function fakeContext(screens: (string | null)[]) {
  let reads = 0
  const invoke = vi.fn(async (id: string) => {
    if (id === 'node.get') {
      return { node }
    }
    if (id === 'session.presentationSnapshot') {
      const screen = screens[Math.min(reads, screens.length - 1)]
      reads += 1
      if (screen === null) {
        throw new CliError('context.unreachable', 3, 'Worker unreachable.')
      }
      return { cols: 80, rows: 24, serializedScreen: screen }
    }
    throw new Error(`unexpected ${id}`)
  })
  const stderr: string[] = []
  const io = {
    signal: new AbortController().signal,
    stderr: { write: (text: string) => stderr.push(text) },
  }
  return {
    ctx: { invoke, io } as never,
    reads: () => reads,
    stderr: () => stderr.join(''),
  }
}

const listening = /Listening/m

describe('terminal wait --until output', () => {
  it('ignores a matching line printed before the wait started', async () => {
    const { ctx, reads, stderr } = fakeContext([
      '$ npm start\nListening on 3000\n^C\n$ npm start',
      '$ npm start\nListening on 3000\n^C\n$ npm start',
      '$ npm start\nListening on 3000\n^C\n$ npm start\nListening on 3001',
    ])
    const result = await waitForTerminal(ctx, node, {
      until: { kind: 'output', pattern: listening },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123',
    })
    expect(result).toMatchObject({ matched: 'Listening on 3001' })
    expect(reads()).toBe(3)
    // A plain wait is its own continuation: nothing to announce.
    expect(stderr()).toBe('')
  })

  it('says how to continue before it waits, for a command that started the terminal', async () => {
    const { ctx, stderr } = fakeContext(['$ npm start', '$ npm start\nListening on 3000'])
    await waitForTerminal(ctx, node, {
      until: { kind: 'output', pattern: listening },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123',
      announce: true,
    })
    // Said before the wait: a caller cut off by its own time limit still knows how to go on.
    expect(stderr()).toBe(
      'Waiting for terminal node-123. If interrupted, continue with: opencove terminal wait --node node-123 (the command keeps running; do not run it again).\n',
    )
  })

  it('announces nothing for a terminal that had already ended', async () => {
    const ended = {
      ...node,
      terminal: { ...node.terminal, state: 'exited', exitCode: 0 },
    } as unknown as TerminalNode
    const { ctx, stderr } = fakeContext(['$ npm start\nListening on 3000'])
    const result = await waitForTerminal(ctx, ended, {
      until: { kind: 'exit' },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123',
      announce: true,
    })
    expect(result).toMatchObject({ state: 'exited' })
    expect(stderr()).toBe('')
  })

  it('still finds new output after the buffer scrolled past its cap', async () => {
    const filler = Array.from({ length: 5000 }, (_, index) => `line ${index}`)
    const { ctx } = fakeContext([
      [...filler.slice(2), 'Listening on 3000', '$ npm start'].join('\n'),
      [...filler.slice(4), 'Listening on 3000', '$ npm start', 'Listening on 3002', '$'].join('\n'),
    ])
    const result = await waitForTerminal(ctx, node, {
      until: { kind: 'output', pattern: listening },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123',
    })
    expect(result).toMatchObject({ matched: 'Listening on 3002' })
  })

  it('keeps waiting through one transport error while reading output', async () => {
    const { ctx } = fakeContext(['$ npm start', null, '$ npm start\nListening on 3000'])
    const result = await waitForTerminal(ctx, node, {
      until: { kind: 'output', pattern: listening },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123',
    })
    expect(result).toMatchObject({ matched: 'Listening on 3000' })
  })
})
