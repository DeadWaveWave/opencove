import { expect, test } from '@playwright/test'
import type { GetNodeResult } from '../../../src/shared/contracts/dto/nodeControl'
import { shellWord } from '../../../src/app/cli/core/shellWord'
import { terminalCommand } from './terminal'
import { createOutputTerminal, projectId, withOutputWorkspace } from './cli.output.helpers'
import type { Binding, WorkerFixture } from './fixture'

/** The framed output of one CLI call: its exit status and the JSON it printed (stdout or stderr). */
function framed(raw: string): { exit: number; json: Record<string, unknown> } {
  const output = raw
    .split('\n')
    .filter(line => !line.startsWith('Notice: '))
    .join('\n')
  const exit = Number(/\bexit=(\d+)\b/.exec(output)?.[1] ?? NaN)
  const body = output.slice(0, output.lastIndexOf('exit='))
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  expect(start, `Expected CLI JSON in framed terminal output: ${output}`).toBeGreaterThanOrEqual(0)
  return { exit, json: JSON.parse(body.slice(start, end + 1).replaceAll('\n', '')) }
}

async function cli(worker: WorkerFixture, shell: Binding, command: string, label: string) {
  return framed(await terminalCommand(worker, shell, command, label))
}

async function terminalRun(worker: WorkerFixture, nodeId: string) {
  return (await worker.invoke<GetNodeResult>('node.get', { nodeId }, 'query')).node.terminal
}

test('terminal run --wait reports the exit code and output tail, and list filters by state', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines; see the report')
  await withOutputWorkspace([], async (worker, shell) => {
    const failed = await cli(worker, shell, 'opencove terminal run "exit 3" --wait', 'EXIT3')
    expect(failed.exit).toBe(1)
    expect(failed.json).toMatchObject({ changed: true, state: 'exited', exitCode: 3 })
    expect(failed.json.endedAt === null || typeof failed.json.endedAt === 'string').toBe(true)

    const hello = await cli(worker, shell, 'opencove terminal run "printf hello" --wait', 'HELLO')
    expect(hello.exit).toBe(0)
    expect(hello.json).toMatchObject({ state: 'exited', exitCode: 0, command: 'printf hello' })
    expect((hello.json.outputTail as string[]).join('\n')).toContain('hello')

    const failedId = (failed.json.node as { id: string }).id
    // The Worker's recorder writes the run record durably, not only in memory.
    await expect.poll(async () => (await terminalRun(worker, failedId))?.endedAt).toBeTruthy()

    const listed = await cli(worker, shell, 'opencove terminal list --state exited', 'LIST')
    expect(listed.exit).toBe(0)
    const terminals = listed.json.terminals as { id: string; state: string; exitCode: number }[]
    expect(terminals.map(t => t.id).toSorted()).toEqual(
      [failedId, (hello.json.node as { id: string }).id].toSorted(),
    )
    expect(terminals.every(t => t.state === 'exited')).toBe(true)
  })
})

test('terminal send types only into terminals the caller created', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines; see the report')
  await withOutputWorkspace([], async (worker, shell) => {
    const started = await cli(worker, shell, 'opencove terminal run "sh" --title Child', 'START')
    expect(started.exit).toBe(0)
    const child = (started.json.node as { id: string }).id
    const sent = await cli(
      worker,
      shell,
      `opencove terminal send --node ${child} --text ${shellWord('echo TYPED_$((40+2))')} --enter`,
      'SEND',
    )
    expect(sent.exit).toBe(0)
    expect(sent.json).toMatchObject({ changed: true, nodeId: child })
    let lines: string[] = []
    await expect
      .poll(async () => {
        const read = await cli(worker, shell, `opencove terminal read --node ${child}`, 'READ')
        lines = read.json.lines as string[]
        return lines.some(line => line.trim() === 'TYPED_42')
      })
      .toBe(true)

    // A terminal the user created (bearer, no creation record) is not the caller's to type into.
    const foreign = await createOutputTerminal(worker)
    const refused = await cli(
      worker,
      shell,
      `opencove terminal send --node ${foreign.nodeId} --text ls --enter -o json`,
      'REFUSED',
    )
    expect(refused.exit).toBe(4)
    expect(refused.json).toMatchObject({ error: { code: 'common.forbidden' } })
    expect(JSON.stringify(refused.json)).toContain('Nothing was sent.')

    const stopped = await cli(worker, shell, `opencove terminal stop --node ${child}`, 'STOP')
    expect(stopped.exit).toBe(0)
    expect(stopped.json).toMatchObject({ changed: true })
    await expect.poll(async () => (await terminalRun(worker, child))?.state).toBe('exited')
    const again = await cli(worker, shell, `opencove terminal stop --node ${child}`, 'STOP_AGAIN')
    expect(again.json).toMatchObject({ changed: false, state: 'exited' })
  })
})

test('after a Worker restart a terminal reports its recorded exit or unknown, never running', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines; see the report')
  await withOutputWorkspace([], async (worker, shell) => {
    const ended = await cli(worker, shell, 'opencove terminal run "exit 3" --wait', 'ENDED')
    const endedId = (ended.json.node as { id: string }).id
    const live = await cli(worker, shell, 'opencove terminal run "sleep 600"', 'LIVE')
    const liveId = (live.json.node as { id: string }).id
    expect(await terminalRun(worker, liveId)).toMatchObject({ state: 'running' })
    await expect.poll(async () => (await terminalRun(worker, endedId))?.endedAt).toBeTruthy()

    await worker.restart()

    expect(await terminalRun(worker, endedId)).toMatchObject({ state: 'exited', exitCode: 3 })
    // Shutdown killed the session: that death is not the command's outcome, and nobody observes it.
    expect(await terminalRun(worker, liveId)).toMatchObject({
      state: 'unknown',
      exitCode: null,
      command: null,
    })
    const reader = await worker.createTerminal(projectId)
    const got = await cli(worker, reader, `opencove terminal get --node ${liveId}`, 'AFTER')
    expect(got.exit).toBe(0)
    expect(got.json).toMatchObject({ state: 'unknown' })
    const waited = await cli(worker, reader, `opencove terminal wait --node ${liveId}`, 'WAIT')
    expect(waited.exit).toBe(1)
    expect(waited.json).toMatchObject({ state: 'unknown', reason: 'session_not_observed' })
  })
})
