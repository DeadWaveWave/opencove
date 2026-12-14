import { expect, test } from '@playwright/test'
import type { GetNodeResult } from '../../../src/shared/contracts/dto/nodeControl'
import { shellWord } from '../../../src/app/cli/core/shellWord'
import { terminalCommand } from './terminal'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createOutputTerminal, projectId, spaceId, withOutputWorkspace } from './cli.output.helpers'
import { withWorker, type Binding, type WorkerFixture } from './fixture'

/** The framed output of one CLI call: its exit status and the JSON it printed (stdout or stderr). */
function framed(raw: string): { exit: number; json: Record<string, unknown> } {
  const output = raw
    .split('\n')
    .filter(line => !line.startsWith('Notice: '))
    .join('\n')
  const exit = Number(/\bexit=(\d+)\b/.exec(output)?.[1] ?? NaN)
  const body = output.slice(0, output.lastIndexOf('exit='))
  // The JSON starts a line; a stderr sentence before it may quote a command holding braces.
  const lineStart = body.search(/(?:^|\n)\{/u)
  const start = lineStart < 0 ? -1 : body.indexOf('{', lineStart)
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

    // An ended terminal is quiet; the command's own code decides the exit status.
    const quiet = await cli(
      worker,
      shell,
      'opencove terminal run "exit 3" --until quiet:2s',
      'QUIET3',
    )
    expect(quiet.exit).toBe(1)
    expect(quiet.json).toMatchObject({ state: 'exited', exitCode: 3, quiet: true })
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
      [
        failedId,
        (hello.json.node as { id: string }).id,
        (quiet.json.node as { id: string }).id,
      ].toSorted(),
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
    expect(refused.json).toMatchObject({
      error: { code: 'common.forbidden', details: { reason: 'not_created_by_caller' } },
    })
    // One sentence family for every refusal about whose target it is.
    expect(JSON.stringify(refused.json)).toContain(
      'a terminal types only into terminals it started',
    )
    expect(JSON.stringify(refused.json)).toContain('Nothing was changed.')

    const stopped = await cli(worker, shell, `opencove terminal stop --node ${child}`, 'STOP')
    expect(stopped.exit).toBe(0)
    // A killed process has no exit code of its own: never a made-up clean 0.
    expect(stopped.json).toMatchObject({ changed: true, stopped: true })
    expect(stopped.json.exitCode).not.toBe(0)
    await expect.poll(async () => (await terminalRun(worker, child))?.state).toBe('exited')
    expect(await terminalRun(worker, child)).toMatchObject({ stopped: true, exitCode: null })
    const again = await cli(worker, shell, `opencove terminal stop --node ${child}`, 'STOP_AGAIN')
    expect(again.json).toMatchObject({ changed: false, state: 'exited' })
  })
})

test('terminal stop refuses the caller’s own shell unless --including-self', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines; see the report')
  await withOutputWorkspace([], async (worker, shell) => {
    const refused = await cli(worker, shell, 'opencove terminal stop --node @self -o json', 'SELF')
    expect(refused.exit).toBe(2)
    expect(refused.json).toMatchObject({
      error: {
        code: 'common.invalid_input',
        next: [expect.stringMatching(/^opencove terminal stop --node .*@self.* --including-self$/)],
      },
    })
    expect(JSON.stringify(refused.json)).toContain('Nothing was changed.')
    expect(await terminalRun(worker, shell.nodeId)).toMatchObject({ state: 'running' })

    // The shell ends with the command, so no framed answer comes back: read the run record.
    await worker.invoke('session.writeNode', {
      ...shell,
      data: 'opencove terminal stop --node @self --including-self\r',
    })
    await expect.poll(async () => (await terminalRun(worker, shell.nodeId))?.state).toBe('exited')
    expect(await terminalRun(worker, shell.nodeId)).toMatchObject({ stopped: true })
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
    const killed = await cli(worker, shell, 'opencove terminal run "sleep 600"', 'KILLED')
    const killedId = (killed.json.node as { id: string }).id
    expect(
      (await cli(worker, shell, `opencove terminal stop --node ${killedId}`, 'STOP')).exit,
    ).toBe(0)
    await expect.poll(async () => (await terminalRun(worker, killedId))?.endedAt).toBeTruthy()

    await worker.restart()

    expect(await terminalRun(worker, endedId)).toMatchObject({ state: 'exited', exitCode: 3 })
    // The recorded stop outlives the Worker: still stopped, never a clean 0.
    expect(await terminalRun(worker, killedId)).toMatchObject({
      state: 'exited',
      stopped: true,
      exitCode: null,
    })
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

test('terminal run returns the command it started, and --until output returns once it prints', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines; see the report')
  await withOutputWorkspace([], async (worker, shell) => {
    const idle = 'node -e "setInterval(() => {}, 1000)"'
    const started = await cli(worker, shell, `opencove terminal run ${shellWord(idle)}`, 'IDLE')
    expect(started.exit).toBe(0)
    expect(started.json).toMatchObject({ changed: true, state: 'running', command: idle })
    // Where it runs, from the node's record: the same in run and get.
    expect(typeof started.json.cwd).toBe('string')
    const startedId = (started.json.node as { id: string }).id
    const got = await cli(worker, shell, `opencove terminal get --node ${startedId}`, 'GET')
    expect(got.json.cwd).toBe(started.json.cwd)

    const server =
      "node -e \"setTimeout(() => console.log('rea' + 'dy'), 300); setInterval(() => {}, 1000)\""
    const up = await cli(
      worker,
      shell,
      `opencove terminal run ${shellWord(server)} --until output:ready --timeout 15s`,
      'UNTIL',
    )
    expect(up.exit).toBe(0)
    expect(up.json).toMatchObject({
      changed: true,
      state: 'running',
      command: server,
      matched: 'ready',
    })
    const upId = (up.json.node as { id: string }).id
    expect(await terminalRun(worker, upId)).toMatchObject({ state: 'running' })
  })
})

/** Whether a process with this ID still runs (signal 0 only checks). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('terminal restart runs the command again in a new terminal that takes the old one’s place', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines; see the report')
  await withOutputWorkspace([], async (worker, shell) => {
    const server = `node -e "console.log('up '+process.pid);setInterval(()=>{},1000)"`
    const started = await cli(
      worker,
      shell,
      `opencove terminal run ${shellWord(server)} --title Server --shell /bin/sh --until output:up --timeout 15s`,
      'START',
    )
    expect(started.exit).toBe(0)
    const oldId = (started.json.node as { id: string }).id
    await worker.invoke('node.update', {
      kind: 'terminal',
      nodeId: oldId,
      labelColorOverride: 'blue',
    })
    const oldPid = Number(/up (\d+)/.exec(String(started.json.matched))?.[1])
    expect(alive(oldPid)).toBe(true)
    const before = (await worker.invoke<GetNodeResult>('node.get', { nodeId: oldId }, 'query')).node

    const restarted = await cli(
      worker,
      shell,
      `opencove terminal restart --node ${oldId} --until output:up --timeout 15s -o json`,
      'RESTART',
    )
    expect(restarted.exit).toBe(0)
    // The shape terminal run returns, plus replaced.
    const result = restarted.json as {
      node: { id: string }
      matched: string
      replaced: { nodeId: string; outputTail: string[] }
    }
    expect(result.node.id).not.toBe(oldId)
    expect(result).toMatchObject({
      changed: true,
      node: { title: 'Server', spaceId: before.spaceId },
      state: 'running',
      command: server,
    })
    expect(result.replaced.nodeId).toBe(oldId)
    expect(result.replaced.outputTail).toContain(`up ${oldPid}`)
    const newPid = Number(/up (\d+)/.exec(result.matched)?.[1])
    expect(newPid).toBeGreaterThan(0)
    expect(newPid).not.toBe(oldPid)
    await expect.poll(() => alive(oldPid)).toBe(false)

    const after = await worker.invoke<GetNodeResult>(
      'node.get',
      { nodeId: result.node.id },
      'query',
    )
    // Same frame, Space, label color and shell as the old terminal.
    expect(after.node).toMatchObject({
      frame: before.frame,
      spaceId: before.spaceId,
      labelColor: 'blue',
    })
    expect(after.node.terminal).toMatchObject({
      state: 'running',
      command: server,
      shell: '/bin/sh',
    })
    await expect(worker.invoke('node.get', { nodeId: oldId }, 'query')).rejects.toThrow()
  })
})

test('terminal restart of an exited terminal reports its exit code', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines; see the report')
  await withOutputWorkspace([], async (worker, shell) => {
    const command = 'node -e "process.exit(3)"'
    const ended = await cli(
      worker,
      shell,
      `opencove terminal run ${shellWord(command)} --wait`,
      'END',
    )
    expect(ended.exit).toBe(1)
    const oldId = (ended.json.node as { id: string }).id
    const restarted = await cli(
      worker,
      shell,
      `opencove terminal restart --node ${oldId} --wait --timeout 15s -o json`,
      'RESTART',
    )
    // The new run exits 3 as well: the wait's exit status, as terminal run --wait reports it.
    expect(restarted.exit).toBe(1)
    expect(restarted.json).toMatchObject({
      changed: true,
      command,
      state: 'exited',
      exitCode: 3,
      replaced: { nodeId: oldId, state: 'exited', exitCode: 3 },
    })
    expect((restarted.json.node as { id: string }).id).not.toBe(oldId)
  })
})

test('terminal restart of a terminal moved into a Space of another directory runs it there and says so', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines; see the report')
  await withWorker(async worker => {
    const src = join(worker.workspace, 'src')
    await mkdir(src)
    await worker.seed(
      projectId,
      [],
      [
        {
          id: spaceId,
          name: 'Main',
          directoryPath: worker.workspace,
          nodeIds: [],
          rect: { x: 0, y: 0, width: 8000, height: 8000 },
        },
        {
          id: 'space-front',
          name: 'Front',
          directoryPath: src,
          nodeIds: [],
          rect: { x: 9000, y: 0, width: 3000, height: 3000 },
        },
      ],
    )
    const shell = await createOutputTerminal(worker)
    const started = await cli(worker, shell, 'opencove terminal run pwd --title Pwd --wait', 'PWD')
    expect(started).toMatchObject({ exit: 0, json: { cwd: worker.workspace } })
    const oldId = (started.json.node as { id: string }).id
    const moved = await cli(worker, shell, `opencove node move --node ${oldId} --to Front`, 'MOVE')
    expect(moved.exit).toBe(0)

    const preview = await cli(
      worker,
      shell,
      `opencove terminal restart --node ${oldId} --dry-run -o json`,
      'PREVIEW',
    )
    expect(preview).toMatchObject({
      exit: 0,
      json: {
        dryRun: true,
        cwd: src,
        replaced: { cwd: worker.workspace },
        warnings: ['cwd_changes'],
      },
    })

    const restarted = await cli(
      worker,
      shell,
      `opencove terminal restart --node ${oldId} --wait --timeout 15s -o json`,
      'RESTART',
    )
    expect(restarted).toMatchObject({
      exit: 0,
      json: { cwd: src, replaced: { nodeId: oldId, cwd: worker.workspace } },
    })
    expect(restarted.json.warnings).toContain('cwd_changed')
    expect(restarted.json.outputTail).toContain(src)
  })
})
