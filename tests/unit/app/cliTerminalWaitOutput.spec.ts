// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { CliError } from '../../../src/app/cli/core/errors'
import {
  cursorOfForTests,
  outputMatcherForTests,
  parseOutputCursor,
  parseTerminalUntil,
  readOutputBaseline,
  skipEchoForTests,
  typedLines,
  waitForTerminal,
  type TerminalNode,
  type TerminalWaitUntil,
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

/** An output condition's matcher without the clock: the index of the first matching line. */
const firstLine = (pattern: RegExp) => (lines: readonly string[]) =>
  lines.findIndex(line => pattern.test(line))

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
      until: { kind: 'output', firstMatch: firstLine(listening), source: 'Listening' },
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
      until: { kind: 'output', firstMatch: firstLine(listening), source: 'Listening' },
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
      until: { kind: 'output', firstMatch: firstLine(/http:\/\/\S+/m), source: 'http://\\S+' },
      timeoutMs: 300,
      resumeCommand: "opencove terminal wait --node node-123 --until 'output:http://\\S+'",
    }).catch((e: unknown) => e)) as CliError
    expect(error).toMatchObject({
      code: 'terminal.wait_timeout',
      exitCode: 124,
      message:
        'Timed out after 300ms waiting for the terminal. No line matched http://\\S+. It is still running and nothing was sent to it.',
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
      until: { kind: 'output', firstMatch: firstLine(listening), source: 'Listening' },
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
      until: { kind: 'output', firstMatch: firstLine(listening), source: 'Listening' },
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
      until: { kind: 'output', firstMatch: firstLine(listening), source: 'Listening' },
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
      until: { kind: 'output', firstMatch: firstLine(listening), source: 'Listening' },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123',
    })
    expect(result).toMatchObject({ matched: 'Listening on 3002' })
  })

  it('keeps waiting through one transport error while reading output', async () => {
    const { ctx } = fakeContext(['$ npm start', null, '$ npm start\nListening on 3000'])
    const result = await waitForTerminal(ctx, node, {
      until: { kind: 'output', firstMatch: firstLine(listening), source: 'Listening' },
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
      until: { kind: 'output', firstMatch: firstLine(listening), source: 'Listening' },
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
  async function sendAndWait(
    screens: string[],
    typed: string,
    source: string,
    timeoutMs = 10_000,
    until: TerminalWaitUntil = {
      kind: 'output',
      firstMatch: firstLine(new RegExp(source, 'm')),
      source,
    },
  ) {
    const fake = fakeContext(screens)
    const after = await readOutputBaseline(fake.ctx, node)
    const outcome = await waitForTerminal(fake.ctx, node, {
      until,
      timeoutMs,
      resumeCommand: `opencove terminal wait --node node-123 --until output:${source}`,
      after,
      echo: typedLines(typed),
      typed: true,
      announce: true,
    }).catch((error: unknown) => error)
    return Object.assign(outcome as Record<string, unknown>, { stderr: fake.stderr() })
  }

  it('skips the prompt line the typed text rewrote, and returns the lines printed up to the match', async () => {
    const result = await sendAndWait(
      ['$ ', '$ grep -r TODO .', '$ grep -r TODO .\nscanning\na.ts: // TODO later\n$ '],
      'grep -r TODO .',
      'TODO',
    )
    expect(result).toMatchObject({
      matched: 'a.ts: // TODO later',
      outputTail: ['scanning', 'a.ts: // TODO later'],
    })
  })

  it('skips an echo on its own new line', async () => {
    const result = await sendAndWait(
      ['PS> ', 'PS> \ngrep -r TODO .', 'PS> \ngrep -r TODO .\nb.ts: TODO'],
      'grep -r TODO .',
      'TODO',
    )
    expect(result).toMatchObject({ matched: 'b.ts: TODO' })
  })

  it('counts every line after the baseline when nothing echoes, even one holding the typed text', async () => {
    // Echo off: the first line is not the echo, so a later line holding "secret" is output.
    const result = await sendAndWait(
      ['Password: ', 'Password: \nWelcome', 'Password: \nWelcome\nsecret accepted'],
      'secret',
      'accepted',
    )
    expect(result).toMatchObject({ matched: 'secret accepted' })
  })

  it('keeps output printed between the echoes of a pasted multi-line text', async () => {
    const result = await sendAndWait(
      ['$ ', '$ echo alpha\nalpha\n$ echo done\ndone\n$ '],
      'echo alpha\necho done',
      '^alpha$',
    )
    expect(result).toMatchObject({ matched: 'alpha' })
    const done = await sendAndWait(
      ['$ ', '$ echo alpha\nalpha\n$ echo done\ndone\n$ '],
      'echo alpha\necho done',
      'done',
    )
    expect(done).toMatchObject({ matched: 'done' })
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

  it('announces a continuation only once the echo was read: running it never matches the echo', async () => {
    const screens = ['$ ', '$ ', '$ echo done', '$ echo done', '$ echo done', '$ echo done\ndone']
    const result = await sendAndWait(screens, 'echo done', 'done')
    expect(result).toMatchObject({ matched: 'done' })
    const cursor = /--after (\S+) \(/.exec(String(result.stderr))?.[1]
    expect(cursor).toBe(cursorOfForTests(['$ echo done']))
    // The continuation as printed, run against the screen with the echo and no output yet.
    const resumed = fakeContext(['$ echo done', '$ echo done\ndone'])
    const waited = await waitForTerminal(resumed.ctx, node, {
      until: { kind: 'output', firstMatch: firstLine(/done/m), source: 'done' },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123 --until output:done',
      after: parseOutputCursor(cursor),
      reportAlreadyPrinted: true,
    })
    expect(waited).toMatchObject({ matched: 'done' })
    expect(waited).not.toHaveProperty('alreadyPrinted')
  })

  // A typed line wider than the window wraps; an erase at the start of the new row (or a replay
  // that kept no wrap flag) leaves the echo as two lines, the second holding the regex's text.
  const late = `node -e "setTimeout(()=>console.log('RESULT ok'),1500)"`
  const wrapShapes = {
    // bash wraps with ' \r': the row breaks inside the word.
    bash: ['bash-3.2$ node -e "setTimeout(()=>console.log(\'RES', 'ULT ok\'),1500)"'],
    // zsh wraps with ' \r<char>\r' after a longer prompt.
    zsh: ['user@host ~ % node -e "setTimeout(()=>c', "onsole.log('RESULT ok'),1500)\""],
  }

  for (const [shell, rows] of Object.entries(wrapShapes)) {
    it(`skips a ${shell} echo split over two rows at the wrap point`, async () => {
      const prompt = rows[0].slice(0, rows[0].indexOf('node'))
      const echo = rows.join('\n')
      const result = await sendAndWait(
        [prompt, echo, `${echo}\nRESULT ok\n${prompt}`],
        late,
        'RESULT',
      )
      expect(result).toMatchObject({ matched: 'RESULT ok', outputTail: ['RESULT ok'] })
      expect(skipEchoForTests(rows, { pending: typedLines(late), seen: false })).toEqual({
        fresh: [],
        state: { pending: [], seen: true },
      })
    })
  }

  it('waits for an echo that has only begun, and matches the whitespace a wrap dropped', async () => {
    const typed = 'grep -r TODO lib'
    // The first read shows the echo up to the wrap; the space at the margin is not kept.
    const result = await sendAndWait(
      ['$ ', '$ grep -r', '$ grep -r\nTODO lib', '$ grep -r\nTODO lib\nlib/a.ts: TODO\n$ '],
      typed,
      'TODO',
    )
    expect(result).toMatchObject({ matched: 'lib/a.ts: TODO' })
    expect(skipEchoForTests(['$ grep -r'], { pending: [typed], seen: false })).toEqual({
      fresh: [],
      state: { pending: [typed], seen: false },
      begun: true,
    })
  })

  it('skips a later typed line whose echo wraps, and never joins an echo onto output before it', () => {
    const second = `echo ${'x'.repeat(30)} TODO`
    const skipped = skipEchoForTests(
      ['$ echo one', 'one', `$ echo ${'x'.repeat(20)}`, `${'x'.repeat(10)} TODO`, 'TODO done'],
      { pending: typedLines(`echo one\n${second}`), seen: false },
    )
    expect(skipped).toEqual({ fresh: ['one', 'TODO done'], state: { pending: [], seen: true } })
    // The head is output, not the start of an echo: every line counts.
    const counted = skipEchoForTests(['Welcome', 'echo one'], {
      pending: ['echo one'],
      seen: false,
    })
    expect(counted.fresh).toEqual(['Welcome', 'echo one'])
  })
})

describe('--until quiet:<duration>', () => {
  it('parses a duration of at least one second and refuses a shorter one', () => {
    expect(parseTerminalUntil('quiet:2s')).toEqual({ kind: 'quiet', ms: 2000, source: '2s' })
    expect(parseTerminalUntil('quiet:1500ms')).toMatchObject({ ms: 1500 })
    for (const bad of ['quiet:', 'quiet:500ms', 'quiet:5', 'quiet:abc']) {
      expect(() => parseTerminalUntil(bad), bad).toThrow(
        expect.objectContaining({ code: 'cli.usage', exitCode: 2 }),
      )
    }
  })

  it('returns once nothing new was printed for that long, with the lines printed after the echo', async () => {
    const fake = fakeContext(['$ ', '$ make', '$ make\nbuilding', '$ make\nbuilding\ndone\n$ '])
    const after = await readOutputBaseline(fake.ctx, node)
    const started = Date.now()
    const result = await waitForTerminal(fake.ctx, node, {
      until: { kind: 'quiet', ms: 1000, source: '1s' },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123 --until quiet:1s',
      after,
      echo: typedLines('make'),
      typed: true,
    })
    expect(result).toMatchObject({
      matched: null,
      quiet: true,
      outputTail: ['building', 'done', '$ '],
    })
    expect(Date.now() - started).toBeGreaterThanOrEqual(1000)
  })

  it('times out while output keeps coming', async () => {
    let n = 0
    const fake = fakeContext(Array.from({ length: 50 }, () => `tick ${(n += 1)}`))
    const error = (await waitForTerminal(fake.ctx, node, {
      until: { kind: 'quiet', ms: 1000, source: '1s' },
      timeoutMs: 1500,
      resumeCommand: 'opencove terminal wait --node node-123 --until quiet:1s',
    }).catch((e: unknown) => e)) as CliError
    expect(error).toMatchObject({ code: 'terminal.wait_timeout', exitCode: 124 })
    expect(error.message).toContain('The output did not stay quiet for 1s.')
  })
})

const MATCH_CHARS = 4096

/** A pattern stand-in whose test of `slowOn` never ends and of any other line takes `ms`. */
const busy = (ms: number, slowOn?: string) =>
  ({
    test(line: string) {
      const end = line === slowOn ? Infinity : Date.now() + ms
      while (Date.now() < end) {
        // The clock, not the pattern, ends this.
      }
      return line === 'ready'
    },
  }) as unknown as RegExp

describe('--until output on output another program controls', () => {
  it('refuses no valid pattern for its shape', () => {
    for (const source of [
      '(\\d+\\.)+\\d+',
      '(?:\\d+\\.)+$',
      '((ab)+)+',
      '(x+){2,}',
      '^(a+)+$',
      '(ready|listening) on .+',
      'Listening on',
      '[(+]+ done',
      'Tests .*(passed|failed)',
    ]) {
      expect(parseTerminalUntil(`output:${source}`), source).toMatchObject({ kind: 'output' })
    }
    const version = parseTerminalUntil('output:(\\d+\\.)+\\d+ ready$')
    expect(version.kind === 'output' && version.firstMatch(['starting', 'v1.20.3 ready'])).toBe(1)
  })

  it('stops a pattern whose backtracking explodes on a line, within its clock', () => {
    const until = parseTerminalUntil('output:^(a+)+$')
    if (until.kind !== 'output') {
      throw new Error('expected an output condition')
    }
    const began = Date.now()
    // Without the clock this line takes minutes.
    expect(until.firstMatch([`${'a'.repeat(40)}b`])).toBe('slow')
    expect(Date.now() - began).toBeLessThan(5_000)
    // The same pattern still works on lines it handles.
    expect(until.firstMatch(['b', 'aaa'])).toBe(1)
  })

  it('blames the pattern only when one line alone uses the clock', () => {
    const lines = [...Array.from({ length: 12 }, (_, at) => `line ${at}`), 'ready']
    // 12 lines of 30 ms use up a 300 ms clock between them; no single line does, and the read's
    // deadline (900 ms) leaves room for a slow machine.
    expect(outputMatcherForTests(busy(30), 300)(lines)).toBe(12)
    expect(outputMatcherForTests(busy(30), 300)(lines.slice(0, 12))).toBe(-1)
    // One line that never finishes is the pattern's fault, wherever it sits.
    expect(outputMatcherForTests(busy(1, 'line 7'), 100)(lines)).toBe('slow')
  })

  it('gives one read of the output four clocks, however many lines it holds', () => {
    // Each line stays just inside its own clock, so no single line is ever stopped: without a
    // limit for the whole read, 200 such lines would hold the wait for 16 seconds.
    const lines = Array.from({ length: 200 }, (_, at) => `line ${at}`)
    const began = Date.now()
    expect(outputMatcherForTests(busy(80), 100)(lines)).toBe('slow')
    expect(Date.now() - began).toBeLessThan(2_000)
  })

  it('ends the wait with the terminal untouched when the pattern is too slow', async () => {
    const fake = fakeContext(['$ npm run dev\naaaa'])
    const error = (await waitForTerminal(fake.ctx, node, {
      until: { kind: 'output', firstMatch: () => 'slow', source: '^(a+)+$' },
      timeoutMs: 10_000,
      resumeCommand: 'opencove terminal wait --node node-123 --until "output:^(a+)+$"',
    }).catch((e: unknown) => e)) as CliError
    expect(error).toMatchObject({ code: 'terminal.wait_pattern_slow', exitCode: 1 })
    expect(error.message).toBe(
      'The --until regular expression "^(a+)+$" is too slow on this terminal\'s output, so the wait stopped. It is still running and nothing was sent to it.',
    )
    expect(error.hint).toBe(
      'A pattern gets 1s for a line and 4s for one read of the output. Wait again with a simpler pattern (a repeated group that itself repeats, such as (a+)+, is the usual cause) or with --until quiet:<duration>.',
    )
    expect(error.details).toMatchObject({
      reason: 'pattern_too_slow',
      next: ['opencove terminal read --node node-123'],
      lastKnown: { node: { id: 'node-123' }, state: 'running' },
      outputTail: ['$ npm run dev', 'aaaa'],
    })
    // The command that would repeat the slow pattern is not offered.
    expect(JSON.stringify(error.details)).not.toContain('--until')
  })

  it('tests only the last characters of a huge line', () => {
    const until = parseTerminalUntil('output:ready$')
    if (until.kind !== 'output') {
      throw new Error('expected an output condition')
    }
    expect(until.firstMatch([`${'x'.repeat(MATCH_CHARS * 50)}ready`])).toBe(0)
    // A match that starts before the tested tail is not seen.
    const start = parseTerminalUntil('output:^ready')
    expect(start.kind === 'output' && start.firstMatch([`ready${'x'.repeat(MATCH_CHARS)}`])).toBe(
      -1,
    )
    // The search starts inside the real line, so an anchor or a lookbehind sees what is really
    // before it: neither matches at the cut.
    const cut = `${'x'.repeat(100)}ready${'x'.repeat(MATCH_CHARS - 5)}`
    expect(start.kind === 'output' && start.firstMatch([cut])).toBe(-1)
    const notAfterX = parseTerminalUntil('output:(?<!x)ready')
    expect(notAfterX.kind === 'output' && notAfterX.firstMatch([cut])).toBe(-1)
    expect(notAfterX.kind === 'output' && notAfterX.firstMatch(['ready', cut])).toBe(0)
    // A second read of the same lines answers the same: nothing is carried from one to the next.
    expect(until.firstMatch(['ready', 'ready'])).toBe(0)
    expect(until.firstMatch(['ready', 'ready'])).toBe(0)
    // A polynomial pattern stays fast on a huge line: at most 4 KiB is scanned.
    const poly = parseTerminalUntil('output:(a|a?)b$')
    const began = Date.now()
    expect(poly.kind === 'output' && poly.firstMatch([`${'a'.repeat(200_000)}c`])).toBe(-1)
    expect(Date.now() - began).toBeLessThan(2_000)
  })
})
