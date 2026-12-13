import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { listNodes, withAgentRequest, type CliResult } from './agent-requests.helpers'

test.setTimeout(120_000)

const WAVES = 3
const RESTARTS = 4

test('concurrent restarts of one terminal start its command once', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  await withAgentRequest({}, async ({ worker, cli }) => {
    const countFile = join(worker.workspace, 'count.txt')
    const lines = () =>
      readFile(countFile, 'utf8').then(
        text => text.split('\n').filter(Boolean).length,
        () => 0,
      )
    const counters = async () =>
      (await listNodes(worker)).filter(node => node.kind === 'terminal' && node.title === 'Counter')

    const command = `echo ran >> '${countFile}'; sleep 600`
    const made = await cli.run(['terminal', 'run', command, '--title', 'Counter', '-q'])
    expect(made.status, made.stderr).toBe(0)
    let current = made.stdout.trim()
    await expect.poll(lines).toBe(1)

    for (let wave = 1; wave <= WAVES; wave += 1) {
      // eslint-disable-next-line no-await-in-loop -- Each wave restarts what the last one left.
      const results: CliResult[] = await Promise.all(
        Array.from({ length: RESTARTS }, () =>
          cli.run(['terminal', 'restart', '--node', current, '-o', 'json']),
        ),
      )
      const won = results.filter(result => result.status === 0)
      expect(
        won.length,
        results.map(result => `${result.status} ${result.stderr.slice(0, 300)}`).join('\n'),
      ).toBe(1)
      for (const lost of results.filter(result => result.status !== 0)) {
        const error = lost.error()
        const underWay =
          error.code === 'terminal.restart_superseded' &&
          error.details?.reason === 'restart_under_way'
        const oldGone =
          error.code === 'node.not_found' ||
          (error.code === 'terminal.restart_superseded' &&
            error.details?.reason === 'old_terminal_gone' &&
            error.details?.duplicate !== true)
        expect(
          underWay || oldGone,
          JSON.stringify({ code: error.code, details: error.details }),
        ).toBe(true)
      }
      // eslint-disable-next-line no-await-in-loop -- The command line lands after the restart.
      await expect.poll(lines).toBe(1 + wave)
      // eslint-disable-next-line no-await-in-loop -- Counted once more after the restarts settle.
      const remaining = await counters()
      expect(remaining).toHaveLength(1)
      current = won[0].json().node.id as string
      expect(remaining[0].id).toBe(current)
    }
    // No late start adds a line once every restart has answered.
    await new Promise(done => setTimeout(done, 1500))
    expect(await lines()).toBe(1 + WAVES)
  })
})
