import { expect, test } from '@playwright/test'
import { shellWord } from '../../../src/app/cli/core/shellWord'
import { renderShellCommand } from '../../../src/shared/utils/shellCommand'
import { terminalCommand } from './terminal'
import { withOutputWorkspace } from './cli.output.helpers'
import type { Binding, WorkerFixture } from './fixture'

/** The framed output of one CLI call: its exit status and the JSON it printed (stdout or stderr). */
function framed(raw: string): { exit: number; json: Record<string, unknown>; raw: string } {
  const output = raw
    .split('\n')
    .filter(line => !line.startsWith('Notice: '))
    .join('\n')
  const exit = Number(/\bexit=(\d+)\b/.exec(output)?.[1] ?? NaN)
  const body = output.slice(0, output.lastIndexOf('exit='))
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  expect(start, `Expected CLI JSON in framed terminal output: ${output}`).toBeGreaterThanOrEqual(0)
  return { exit, json: JSON.parse(body.slice(start, end + 1).replaceAll('\n', '')), raw: output }
}

/** One CLI call typed into the caller's shell, its words quoted for that shell. */
async function cli(worker: WorkerFixture, shell: Binding, words: string[], label: string) {
  const command = renderShellCommand(
    ['opencove', ...words.map(shellWord)].join(' '),
    process.platform === 'win32' ? 'powershell' : 'posix',
  )
  return framed(await terminalCommand(worker, shell, command, label))
}

const sendUntil = (node: string, text: string, until: string) => [
  'terminal',
  'send',
  '--node',
  node,
  '--text',
  text,
  '--enter',
  '--until',
  until,
  '--timeout',
  '15s',
]

/** A command every shell runs the same way; the printed word is assembled, never echoed. */
const printing = (first: string, second: string) =>
  `node -e "console.log('${first}' + '${second}')"`

test('a wait sees output already printed; send --until sees only what follows the input', async () => {
  await withOutputWorkspace([], async (worker, shell) => {
    const created = await cli(
      worker,
      shell,
      ['node', 'create', 'terminal', '--title', 'Child', '-o', 'json'],
      'CREATE',
    )
    expect(created.exit).toBe(0)
    const child = (created.json.node as { id: string }).id
    const either = 'output:^(ready|done)\\s*$'

    const ready = await cli(worker, shell, sendUntil(child, printing('rea', 'dy'), either), 'READY')
    expect(ready.exit).toBe(0)
    expect(ready.json).toMatchObject({ changed: true, nodeId: child, matched: 'ready' })
    expect(ready.json).not.toHaveProperty('alreadyPrinted')

    // The line is on screen already: the condition holds, now.
    const waited = await cli(
      worker,
      shell,
      ['terminal', 'wait', '--node', child, '--until', either, '--timeout', '15s'],
      'WAIT',
    )
    expect(waited.exit).toBe(0)
    expect(waited.json).toMatchObject({ state: 'running', matched: 'ready', alreadyPrinted: true })
    expect(waited.raw).toContain('Matched a line printed before this wait began.')

    // The same pattern after typing: "ready" on screen does not count, only the new line does.
    const done = await cli(worker, shell, sendUntil(child, printing('do', 'ne'), either), 'DONE')
    expect(done.exit).toBe(0)
    expect(done.json).toMatchObject({ changed: true, nodeId: child, matched: 'done' })

    // The typed command's own text matches the regex; its echo is not output: the wait returns
    // the line the command prints 1.5 s later.
    const late = `node -e "setTimeout(()=>console.log('RESULT ok'),1500)"`
    const echoed = await cli(worker, shell, sendUntil(child, late, 'output:RESULT'), 'ECHO')
    expect(echoed.exit).toBe(0)
    expect(echoed.json).toMatchObject({ changed: true, nodeId: child })
    expect(String(echoed.json.matched).trim()).toBe('RESULT ok')
    // The lines printed up to the match come with it: no second read.
    expect((echoed.json.outputTail as string[]).map(line => line.trim()).at(-1)).toBe('RESULT ok')

    // The same command wider than any terminal window: the shell wraps its echo onto further
    // rows (#967), which hold the regex's text too. The padding is a JavaScript comment.
    const wide = `node -e "setTimeout(()=>console.log('RESULT wide'),1500)//${'x'.repeat(240)}"`
    const wrapped = await cli(worker, shell, sendUntil(child, wide, 'output:RESULT'), 'WIDE')
    expect(wrapped.exit).toBe(0)
    expect(String(wrapped.json.matched).trim()).toBe('RESULT wide')

    // Wait until nothing new was printed for 2 s: the typed command's output, not its echo.
    const quiet = await cli(
      worker,
      shell,
      [
        'terminal',
        'send',
        '--node',
        child,
        '--text',
        printing('qu', 'iet'),
        '--enter',
        '--until',
        'quiet:2s',
        '--timeout',
        '15s',
      ],
      'QUIET',
    )
    expect(quiet.exit).toBe(0)
    expect(quiet.json).toMatchObject({ changed: true, matched: null, quiet: true })
    const tail = (quiet.json.outputTail as string[]).map(line => line.trim())
    expect(tail).toContain('quiet')
    expect(tail.some(line => line.includes("console.log('qu'"))).toBe(false)
  })
})
