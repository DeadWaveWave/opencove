import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { listNodes, withAgentRequest, type CliResult } from './agent-requests.helpers'
import type { WorkerFixture } from './fixture'
import { startAnswerProxy } from '../../support/answerProxy'

test.setTimeout(120_000)

/** The built CLI as the node's own process (its genuine grant), talking to `endpoint`. */
async function cliVia(
  worker: WorkerFixture,
  nodeId: string,
  endpoint: string,
  args: string[],
): Promise<CliResult> {
  const grant = JSON.parse(
    await readFile(join(worker.root, `${nodeId}.grant.json`), 'utf8'),
  ) as Record<string, string>
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('OPENCOVE_')),
  )
  return await new Promise(done => {
    const child = spawn(process.execPath, [resolve('out/cli/opencove.mjs'), ...args], {
      cwd: worker.workspace,
      env: { ...env, ...grant, OPENCOVE_CONTROL_URL: endpoint },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), 90_000)
    child.stdout.on('data', chunk => (stdout += chunk))
    child.stderr.on('data', chunk => (stderr += chunk))
    child.once('close', code => {
      clearTimeout(timer)
      done({
        status: code ?? -1,
        stdout,
        stderr,
        json: () => JSON.parse(stdout),
        error: () => JSON.parse(stderr).error,
      })
    })
  })
}

test('a restart whose creation answer is lost starts its command once and succeeds', async () => {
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
    const old = made.stdout.trim()
    await expect.poll(lines).toBe(1)

    const grant = JSON.parse(
      await readFile(join(worker.root, `${cli.nodeId}.grant.json`), 'utf8'),
    ) as Record<string, string>
    const proxy = await startAnswerProxy(grant.OPENCOVE_CONTROL_URL, (operation, nth) =>
      operation === 'node.create' && nth === 1 ? 'break' : 'deliver',
    )
    try {
      const restarted = await cliVia(worker, cli.nodeId, proxy.url, [
        'terminal',
        'restart',
        '--node',
        old,
        '-o',
        'json',
      ])
      expect(restarted.status, restarted.stderr).toBe(0)
      // The first creation reached the Worker and its answer was lost; the same request asked
      // again got that terminal back instead of starting another.
      expect(proxy.lost()).toEqual(['node.create'])
      expect(proxy.requests('node.create')).toBe(2)
      const created = restarted.json().node.id as string
      expect(created).not.toBe(old)
      expect(restarted.json().replaced).toMatchObject({ nodeId: old })
      await expect.poll(lines).toBe(2)
      const remaining = await counters()
      expect(remaining.map(node => node.id)).toEqual([created])
      // No late start adds a line once the restart has answered.
      await new Promise(done => setTimeout(done, 1500))
      expect(await lines()).toBe(2)
    } finally {
      await proxy.close()
    }
  })
})
