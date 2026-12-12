import { expect, test } from '@playwright/test'
import type { ListNodesResult } from '../../../src/shared/contracts/dto/nodeControl'
import { terminalCommand } from './terminal'
import { projectId, withOutputWorkspace } from './cli.output.helpers'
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

async function terminalIds(worker: WorkerFixture): Promise<string[]> {
  const listed = await worker.invoke<ListNodesResult>(
    'node.list',
    { projectId, kind: 'terminal' },
    'query',
  )
  return listed.nodes.map(node => node.id).toSorted()
}

type Results = { target: string; node: { id: string; runningSession: boolean } }[]

test('close all exited terminals: preview, delete, keep the running one and the caller', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  await withOutputWorkspace([], async (worker, shell) => {
    const ids: string[] = []
    for (const [command, label] of [
      ['exit 0', 'E0'],
      ['exit 1', 'E1'],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop -- Terminals are created one after another.
      const run = await cli(worker, shell, `opencove terminal run "${command}" --wait`, label)
      ids.push((run.json.node as { id: string }).id)
    }
    const running = await cli(worker, shell, 'opencove terminal run "sleep 600"', 'RUN')
    const runningId = (running.json.node as { id: string }).id

    const preview = await cli(
      worker,
      shell,
      'opencove node delete --kind terminal --state exited --all --dry-run',
      'PREVIEW',
    )
    expect(preview.exit).toBe(0)
    // A preview counts what the real run would change; dryRun says nothing was written.
    expect(preview.json).toMatchObject({ dryRun: true, changed: 2, failed: 0 })
    const previewed = preview.json.results as Results
    expect(previewed.map(item => item.target).toSorted()).toEqual(ids.toSorted())
    expect(previewed.every(item => item.node.runningSession === false)).toBe(true)
    expect(await terminalIds(worker)).toContain(ids[0])

    const deleted = await cli(
      worker,
      shell,
      'opencove node delete --kind terminal --state exited --all',
      'DELETE',
    )
    expect(deleted.exit).toBe(0)
    expect(deleted.json).toMatchObject({ dryRun: false, changed: 2, failed: 0 })
    const left = await terminalIds(worker)
    expect(left).toContain(runningId)
    expect(left).toContain(shell.nodeId)
    expect(left).not.toContain(ids[0])
    expect(left).not.toContain(ids[1])
  })
})

test('node delete refuses the caller’s own node unless --including-self', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  await withOutputWorkspace([], async (worker, shell) => {
    const preview = await cli(worker, shell, 'opencove node delete --node @self --dry-run', 'SELF1')
    expect(preview.exit).toBe(0)
    expect(preview.json).toMatchObject({ dryRun: true, requiresIncludingSelf: true })

    // Stderr in a terminal is the human error text, not JSON.
    const refused = await terminalCommand(
      worker,
      shell,
      'opencove node delete --kind terminal --state running --all',
      'SELF2',
    )
    expect(refused).toMatch(/\bexit=2\b/)
    expect(refused).toContain('Nothing was changed.')
    expect(refused).toContain('--including-self')
    expect(await terminalIds(worker)).toContain(shell.nodeId)
  })
})
