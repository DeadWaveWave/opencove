// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { CliError } from '../../../src/app/cli/core/errors'
import {
  cursorOfForTests,
  parseOutputCursor,
  readOutputBaseline,
  typedLines,
  waitForTerminal,
  type TerminalNode,
} from '../../../src/app/cli/commands/terminalRun'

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
  it('matches a line printed before the wait began at the first read, and says so', async () => {
    const { ctx, reads, stderr } = fakeContext(['$ npm start\nListening on 3000\n$'])
    const result = await waitForTerminal(ctx, node, {
      until: { kind: 'output', pattern: listening, source: 'Listening' },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123',
      reportAlreadyPrinted: true,
    })
    expect(result).toMatchObject({ matched: 'Listening on 3000', alreadyPrinted: true })
    expect(reads()).toBe(1)
    expect(stderr()).toBe('Matched a line printed before this wait began.\n')
  })

  it('carries no flag for a line printed during the wait', async () => {
    const { ctx, stderr } = fakeContext(['$ npm start', '$ npm start\nListening on 3000'])
    const result = await waitForTerminal(ctx, node, {
      until: { kind: 'output', pattern: listening, source: 'Listening' },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123',
      reportAlreadyPrinted: true,
    })
    expect(result).toEqual(expect.objectContaining({ matched: 'Listening on 3000' }))
    expect(result).not.toHaveProperty('alreadyPrinted')
    // A plain wait is its own continuation: nothing to announce.
    expect(stderr()).toBe('')
  })

  it('times out with the output tail, the regex as written and a plain resume command', async () => {
    const { ctx } = fakeContext(['$ npm start\nbooting'])
    const error = (await waitForTerminal(ctx, node, {
      until: { kind: 'output', pattern: /http:\/\/\S+/m, source: 'http://\\S+' },
      timeoutMs: 300,
      resumeCommand: "opencove terminal wait --node node-123 --until 'output:http://\\S+'",
    }).catch((e: unknown) => e)) as CliError
    expect(error).toMatchObject({
      code: 'terminal.wait_timeout',
      exitCode: 124,
      message:
        'Timed out waiting for the terminal. No line matched http://\\S+. It is still running and nothing was sent to it.',
      details: {
        outputTail: ['$ npm start', 'booting'],
        next: ["opencove terminal wait --node node-123 --until 'output:http://\\S+'"],
      },
    })
  })

  it('continues a wait with a baseline exactly where it stopped', async () => {
    const before = '$ npm start\nListening on 3000\n^C\n$ npm start'
    const first = fakeContext([before])
    const error = (await waitForTerminal(first.ctx, node, {
      until: { kind: 'output', pattern: listening, source: 'Listening' },
      timeoutMs: 300,
      resumeCommand: 'opencove terminal wait --node node-123 --until output:Listening',
      after: parseOutputCursor(cursorOfForTests(before.split('\n'))),
      typed: true,
    }).catch((e: unknown) => e)) as CliError
    const next = (error.details as { next: string[] }).next[0]
    expect(next).toBe(
      `opencove terminal wait --node node-123 --until output:Listening --after ${cursorOfForTests(before.split('\n'))}`,
    )
    expect(error.message).toContain('The text was typed; the terminal keeps running.')
    expect(error.hint).toBe(`Keep waiting: ${next}`)

    // The resumed wait skips the lines the first one read and finds the one printed in between.
    const cursor = /--after (\S+)$/.exec(next)?.[1]
    const second = fakeContext([`${before}\nListening on 3001`])
    const result = await waitForTerminal(second.ctx, node, {
      until: { kind: 'output', pattern: listening, source: 'Listening' },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123 --until output:Listening',
      after: parseOutputCursor(cursor),
      reportAlreadyPrinted: true,
    })
    expect(result).toMatchObject({ matched: 'Listening on 3001', alreadyPrinted: true })
  })

  it('reports an exit wait timeout with the tail, or an empty one when the read fails', async () => {
    const { ctx } = fakeContext(['$ npm test\n3 passing'])
    await expect(
      waitForTerminal(ctx, node, {
        until: { kind: 'exit' },
        timeoutMs: 0,
        resumeCommand: 'opencove terminal wait --node node-123',
      }),
    ).rejects.toMatchObject({
      code: 'terminal.wait_timeout',
      details: {
        outputTail: ['$ npm test', '3 passing'],
        next: ['opencove terminal wait --node node-123'],
      },
    })
    const lost = fakeContext([null])
    await expect(
      waitForTerminal(lost.ctx, node, {
        until: { kind: 'exit' },
        timeoutMs: 0,
        resumeCommand: 'opencove terminal wait --node node-123',
      }),
    ).rejects.toMatchObject({ code: 'terminal.wait_timeout', details: { outputTail: [] } })
  })

  it('says how to continue before it waits, for a command that started the terminal', async () => {
    const { ctx, stderr } = fakeContext(['$ npm start', '$ npm start\nListening on 3000'])
    await waitForTerminal(ctx, node, {
      until: { kind: 'output', pattern: listening, source: 'Listening' },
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
      [...filler.slice(2), 'Started', '$ npm start'].join('\n'),
      [...filler.slice(4), 'Started', '$ npm start', 'Listening on 3002', '$'].join('\n'),
    ])
    const result = await waitForTerminal(ctx, node, {
      until: { kind: 'output', pattern: listening, source: 'Listening' },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123',
    })
    expect(result).toMatchObject({ matched: 'Listening on 3002' })
  })

  it('keeps waiting through one transport error while reading output', async () => {
    const { ctx } = fakeContext(['$ npm start', null, '$ npm start\nListening on 3000'])
    const result = await waitForTerminal(ctx, node, {
      until: { kind: 'output', pattern: listening, source: 'Listening' },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123',
    })
    expect(result).toMatchObject({ matched: 'Listening on 3000' })
  })

  it('counts only output printed after a lost baseline, and says so', async () => {
    const { ctx, stderr } = fakeContext([
      'cleared\nListening on 3000',
      'cleared\nListening on 3000\nListening on 3001',
    ])
    const result = await waitForTerminal(ctx, node, {
      until: { kind: 'output', pattern: listening, source: 'Listening' },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123 --until output:Listening',
      after: parseOutputCursor(cursorOfForTests(['build', 'ready', '$'])),
      reportAlreadyPrinted: true,
    })
    expect(result).toMatchObject({ matched: 'Listening on 3001', warnings: ['baseline_lost'] })
    expect(result).not.toHaveProperty('alreadyPrinted')
    expect(stderr()).toBe(
      'The lines read before are no longer in the terminal history (scrolled out or cleared); only output printed from now on counts.\n',
    )
  })
})

describe('terminal send --until output: the echo of the typed text is not output', () => {
  /** Reads the screen before typing (the first screen), then waits as terminal send does. */
  async function sendAndWait(screens: string[], typed: string, source: string, timeoutMs = 10_000) {
    const fake = fakeContext(screens)
    const after = await readOutputBaseline(fake.ctx, node)
    const outcome = await waitForTerminal(fake.ctx, node, {
      until: { kind: 'output', pattern: new RegExp(source, 'm'), source },
      timeoutMs,
      resumeCommand: `opencove terminal wait --node node-123 --until output:${source}`,
      after,
      echo: typedLines(typed),
      typed: true,
    }).catch((error: unknown) => error)
    return outcome as Record<string, unknown>
  }

  it('skips the prompt line the typed text rewrote', async () => {
    const result = await sendAndWait(
      ['$ ', '$ grep -r TODO .', '$ grep -r TODO .\na.ts: // TODO later\n$ '],
      'grep -r TODO .',
      'TODO',
    )
    expect(result).toMatchObject({ matched: 'a.ts: // TODO later' })
  })

  it('skips an echo on its own new line', async () => {
    const result = await sendAndWait(
      ['PS> ', 'PS>\ngrep -r TODO .', 'PS>\ngrep -r TODO .\nb.ts: TODO'],
      'grep -r TODO .',
      'TODO',
    )
    expect(result).toMatchObject({ matched: 'b.ts: TODO' })
  })

  it('counts every line after the baseline when nothing echoes', async () => {
    const result = await sendAndWait(
      ['Password: ', 'Password: \nWelcome', 'Password: \nWelcome\nsecret accepted'],
      'secret',
      'Welcome|accepted',
    )
    expect(result).toMatchObject({ matched: 'Welcome' })
  })

  it('times out with the output tail when only the echo matches', async () => {
    const error = (await sendAndWait(
      ['$ ', '$ grep -r TODO .', '$ grep -r TODO .\nno matches\n$ '],
      'grep -r TODO .',
      'TODO',
      400,
    )) as unknown as CliError
    expect(error).toMatchObject({
      code: 'terminal.wait_timeout',
      details: { outputTail: ['$ grep -r TODO .', 'no matches', '$ '] },
    })
  })

  it('matches the output after the echo when both match, and skips each typed line in order', async () => {
    const result = await sendAndWait(
      ['$ ', '$ echo RESULT', '$ echo RESULT\nRESULT ok\n$ '],
      'echo RESULT',
      'RESULT',
    )
    expect(result).toMatchObject({ matched: 'RESULT ok' })
    const lines = await sendAndWait(
      ['$ ', '$ cat <<EOF\n> TODO one\n> EOF\nTODO one\n$ '],
      'cat <<EOF\nTODO one\nEOF\n',
      'TODO',
    )
    expect(lines).toMatchObject({ matched: 'TODO one' })
  })
})
