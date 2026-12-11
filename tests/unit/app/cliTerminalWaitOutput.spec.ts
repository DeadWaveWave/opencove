// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { CliError } from '../../../src/app/cli/core/errors'
import { waitForTerminal, type TerminalNode } from '../../../src/app/cli/commands/terminalRun'

// The rendered screen is the snapshot text itself, one line per newline.
vi.mock('../../../src/app/cli/core/screenReplay', () => ({
  replayScreen: (snapshot: { serializedScreen: string }) => snapshot.serializedScreen.split('\n'),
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
  return {
    ctx: { invoke, io: { signal: new AbortController().signal } } as never,
    reads: () => reads,
  }
}

const listening = /Listening/m

describe('terminal wait --until output', () => {
  it('ignores a matching line printed before the wait started', async () => {
    const { ctx, reads } = fakeContext([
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
