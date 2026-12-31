import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { personCli, rect } from './agent-requests.helpers'
import { withWorker, type WorkerFixture } from './fixture'
import { startAnswerProxy, type AnswerFate } from '../../support/answerProxy'

test.setTimeout(180_000)
test.skip(process.platform === 'win32', 'POSIX shell command lines')

const projectId = 'two-workers'
const spaceId = 'remote-space'

/**
 * Home and a second real Worker with a proxy between them, and a Space whose folder is on the
 * second one. `fate.of` decides what Home gets of the answers of that Worker.
 */
async function withRemoteSpace(
  run: (context: {
    home: WorkerFixture
    line: Awaited<ReturnType<typeof startAnswerProxy>>
    fate: { of: (operation: string) => AnswerFate }
    /** A command that writes one line each time it runs and then stays; and those lines. */
    command: string
    runs: () => Promise<number>
  }) => Promise<void>,
) {
  await withWorker(async remote => {
    await withWorker(async home => {
      const fate: { of: (operation: string) => AnswerFate } = { of: () => 'deliver' }
      const line = await startAnswerProxy(remote.endpoint(), operation => fate.of(operation))
      try {
        const { endpoint } = await home.invoke<{ endpoint: { endpointId: string } }>(
          'endpoint.register',
          { hostname: '127.0.0.1', port: line.port, token: remote.token, displayName: 'Second' },
        )
        const { mount } = await home.invoke<{ mount: { mountId: string } }>('mount.create', {
          projectId,
          endpointId: endpoint.endpointId,
          rootPath: remote.workspace,
          name: 'Remote',
        })
        await home.seed(
          projectId,
          [],
          [
            {
              id: spaceId,
              name: 'Remote',
              directoryPath: remote.workspace,
              targetMountId: mount.mountId,
              nodeIds: [],
              rect: rect(0, 0, 2400, 1600),
            },
          ],
        )
        const file = join(remote.workspace, `${randomUUID()}.txt`)
        await run({
          home,
          line,
          fate,
          command: `echo ran >> '${file}'; sleep 600`,
          runs: () =>
            readFile(file, 'utf8').then(
              text => text.split('\n').filter(Boolean).length,
              () => 0,
            ),
        })
      } finally {
        await line.close()
      }
    })
  })
}

const runArgs = (command: string) => [
  'terminal',
  'run',
  command,
  '--space',
  spaceId,
  '--shell',
  '/bin/sh',
  '--title',
  'Counter',
]

/** No late start adds a line once the command has answered. */
const settled = () => new Promise(done => setTimeout(done, 1_500))

for (const [name, fateOfSpawn] of [
  ['the connection breaks', 'break'],
  ['time runs out', 'silence'],
] as const) {
  test(`a restart whose start got no answer from the other Worker because ${name} starts its command once and says so`, async () => {
    await withRemoteSpace(async ({ home, line, fate, command, runs }) => {
      const made = await personCli(home, [...runArgs(command), '-q'])
      expect(made.status, made.stderr).toBe(0)
      const old = made.stdout.trim()
      await expect.poll(runs).toBe(1)

      fate.of = operation => (operation === 'pty.spawn' ? fateOfSpawn : 'deliver')
      const restarted = await personCli(home, [
        ...['terminal', 'restart', '--node', old, '-o', 'json'],
      ])

      expect(line.lost()).toEqual(['pty.spawn'])
      await expect.poll(runs).toBe(2)
      await settled()
      expect(await runs()).toBe(2)
      expect(restarted.status).toBe(1)
      const error = restarted.error()
      expect(error).toMatchObject({
        code: 'worker.unavailable',
        retryable: false,
        details: { outcome: 'unknown', lostAnswer: 'home_to_worker', replacedNodeId: old },
        next: [`opencove terminal list --space ${spaceId}`],
      })
      expect(error.message).toContain('not known whether')
      expect(error.message).not.toContain('no new terminal was started')
    })
  })
}

test('a terminal run that got no answer from the other Worker says that the command may run', async () => {
  await withRemoteSpace(async ({ home, line, fate, command, runs }) => {
    fate.of = operation => (operation === 'pty.spawn' ? 'break' : 'deliver')

    const lost = await personCli(home, [...runArgs(command), '-o', 'json'])

    expect(line.lost()).toEqual(['pty.spawn'])
    await expect.poll(runs).toBe(1)
    expect(lost.status).toBe(1)
    expect(lost.error()).toMatchObject({
      code: 'worker.unavailable',
      retryable: false,
      details: { outcome: 'unknown', lostAnswer: 'home_to_worker' },
      next: [`opencove terminal list --space ${spaceId}`],
    })
    expect(lost.error().message).toContain('not known whether')
  })
})

test('a refused connection to the other Worker started nothing, and a restart says so', async () => {
  await withRemoteSpace(async ({ home, line, command, runs }) => {
    const made = await personCli(home, [...runArgs(command), '-q'])
    expect(made.status, made.stderr).toBe(0)
    const old = made.stdout.trim()
    await expect.poll(runs).toBe(1)
    const stopped = await personCli(home, ['terminal', 'stop', '--node', old])
    expect(stopped.status, stopped.stderr).toBe(0)

    await line.close()
    const refused = await personCli(home, ['terminal', 'restart', '--node', old, '-o', 'json'])

    expect(refused.status).toBe(1)
    const error = refused.error()
    expect(error.code).toBe('worker.unavailable')
    expect(error.details?.outcome).toBeUndefined()
    expect(error.message).toContain('no new terminal was started')
    expect(await runs()).toBe(1)
  })
})
